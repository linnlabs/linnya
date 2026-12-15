import { createServer } from 'node:http';
import { URL } from 'node:url';

import { CommandAgentModelControlV1Schema } from '@app/schemas/commands';
import { CitationRefSchema } from '@app/schemas';

export const DETERMINISTIC_OPENAI_MAX_REQUEST_BYTES = 1024 * 1024;
export const DETERMINISTIC_OPENAI_MAX_RESPONSE_BYTES = 64 * 1024;

const CHAT_COMPLETIONS_SUFFIX = '/v1/chat/completions';
const CONTROL_LINE_PREFIX = 'command_control: ';

/**
 * @typedef {{
 *   kind: 'fixed',
 *   value: Record<string, unknown>,
 * }} FixedToolArguments
 */

/**
 * @typedef {{
 *   kind: 'process_from_tool_result',
 *   sourceToolCallId: string,
 *   action: Record<string, unknown>,
 *   useNextCursor?: boolean,
 * }} ProcessToolArgumentsFromResult
 */

/**
 * @typedef {{
 *   kind: 'tool_call',
 *   id: string,
 *   name: string,
 *   arguments: FixedToolArguments | ProcessToolArgumentsFromResult,
 *   citeToolResult?: string,
 *   hold?: string,
 * }} ToolCallStep
 */

/**
 * @typedef {{
 *   kind: 'assistant_text',
 *   id: string,
 *   content: string,
 *   reasoning?: string,
 *   hold?: string,
 *   afterProcess?: { sourceToolCallId: string, maxWaits: number, waitTimeoutMs: number },
 *   expectToolObservation?: { id: string, includes: string },
 *   citeToolResult?: string,
 * }} AssistantTextStep
 */

/** @typedef {ToolCallStep | AssistantTextStep | {kind: 'http_error', id: string, status: 400 | 429 }} DeterministicChatStep */

function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function failContract(message) {
  throw new Error(`[DeterministicOpenAiChatServer] ${message}`);
}

function requireNonEmptyString(value, field) {
  if (typeof value !== 'string' || value.trim().length === 0) {
    failContract(`${field} 必须是非空字符串`);
  }
  return value;
}

function parseSessionPath(url) {
  let pathname;
  try {
    pathname = new URL(url, 'http://127.0.0.1').pathname;
  } catch {
    return null;
  }
  if (!pathname.startsWith('/sessions/') || !pathname.endsWith(CHAT_COMPLETIONS_SUFFIX)) {
    return null;
  }
  const encoded = pathname.slice('/sessions/'.length, -CHAT_COMPLETIONS_SUFFIX.length);
  if (!encoded || encoded.includes('/')) return null;
  try {
    return decodeURIComponent(encoded);
  } catch {
    return null;
  }
}

function readJsonRequest(request, maxRequestBytes) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let totalBytes = 0;
    let tooLarge = false;
    request.on('data', (chunk) => {
      totalBytes += chunk.length;
      if (totalBytes > maxRequestBytes) {
        // 继续排空 socket，但不再缓存正文。直接销毁上传连接会让客户端只看到 EPIPE，
        // 无法稳定验证 provider 的 413 合同。
        tooLarge = true;
        return;
      }
      chunks.push(chunk);
    });
    request.on('end', () => {
      if (tooLarge) {
        reject(Object.assign(new Error('request_too_large'), { statusCode: 413 }));
        return;
      }
      try {
        resolve({
          body: JSON.parse(Buffer.concat(chunks).toString('utf8')),
          requestBytes: totalBytes,
        });
      } catch {
        reject(Object.assign(new Error('invalid_json'), { statusCode: 400 }));
      }
    });
    request.on('aborted', () => {
      reject(Object.assign(new Error('request_aborted'), { statusCode: 400 }));
    });
    request.on('error', reject);
  });
}

function requirePositiveSafeInteger(value, field) {
  if (!Number.isSafeInteger(value) || value <= 0) {
    failContract(`${field} 必须是正整数`);
  }
  return value;
}

function validateChatRequest(body) {
  if (!isRecord(body)) failContract('请求体必须是 JSON 对象');
  requireNonEmptyString(body.model, 'model');
  if (body.stream !== true) failContract('完整 App harness 只接受 stream=true');
  if (!Array.isArray(body.messages) || body.messages.length === 0) {
    failContract('messages 必须是非空数组');
  }
  for (const [index, message] of body.messages.entries()) {
    if (!isRecord(message) || !['system', 'user', 'assistant', 'tool'].includes(message.role)) {
      failContract(`messages[${index}] 不是支持的 Chat Completions 消息`);
    }
  }
  if (!Array.isArray(body.tools)) failContract('tools 必须是数组');
  return body;
}

function readToolMessageContent(messages, sourceToolCallId) {
  const message = messages.findLast((candidate) => (
    isRecord(candidate)
    && candidate.role === 'tool'
    && candidate.tool_call_id === sourceToolCallId
  ));
  if (!message || typeof message.content !== 'string') {
    failContract(`缺少工具结果 ${sourceToolCallId}`);
  }
  return message.content;
}

// 诊断只暴露固定原因；命令输出、handle 和用户消息不能进入 HTTP 错误或观察记录。
function failProcessContract(code) {
  throw Object.assign(new Error(code), { processContractCode: code });
}

function readToolResult(messages, sourceToolCallId) {
  // 模型实际看到的是纯文本 observation；只采信其首行，忽略正文中可能出现的控制行形似文本。
  const firstLine = readToolMessageContent(messages, sourceToolCallId).split('\n', 1)[0];
  if (!firstLine.startsWith(CONTROL_LINE_PREFIX)) failProcessContract('missing_command_control');

  let encodedControl;
  try {
    encodedControl = JSON.parse(firstLine.slice(CONTROL_LINE_PREFIX.length));
  } catch {
    failProcessContract('invalid_command_control');
  }
  const parsedControl = CommandAgentModelControlV1Schema.safeParse(encodedControl);
  if (!parsedControl.success) failProcessContract('invalid_command_control');
  return parsedControl.data;
}

function resolveToolCall(step, messages) {
  if (step.arguments.kind === 'fixed') {
    return {
      id: step.id,
      name: step.name,
      arguments: step.arguments.value,
    };
  }

  const control = readToolResult(messages, step.arguments.sourceToolCallId);
  if (control.status !== 'running') failProcessContract('process_not_running');
  const action = { ...step.arguments.action };
  if (step.arguments.useNextCursor === true) action.cursor = control.next_cursor;
  return {
    id: step.id,
    name: 'process',
    arguments: {
      process_handle: control.process_handle,
      action,
    },
  };
}

// wait 收到新输出也会返回。只有最新工具结果报告成功退出时才发送脚本的最终文本。
function resolveProcessCompletion(step, messages, waitCount) {
  const { sourceToolCallId, maxWaits, waitTimeoutMs } = step.afterProcess;
  const callId = waitCount === 0 ? sourceToolCallId : `${step.id}-wait-${waitCount}`;
  const control = readToolResult(messages, callId);
  if (control.status === 'completed' && control.terminal.outcome === 'exited' && control.terminal.exitCode === 0) return step;
  if (control.status !== 'running') failProcessContract('process_did_not_exit_successfully');
  if (waitCount >= maxWaits) failProcessContract('process_wait_limit');
  return {
    kind: 'tool_call', id: `${step.id}-wait-${waitCount + 1}`, name: 'process',
    arguments: { kind: 'fixed', value: {
      process_handle: control.process_handle,
      action: { type: 'wait', cursor: control.next_cursor, wait_timeout_ms: waitTimeoutMs },
    } },
  };
}

function sseFrame(payload) {
  return `data: ${JSON.stringify(payload)}\n\n`;
}

function citationFromTool(messages, toolCallId) {
  const observation = readToolMessageContent(messages, toolCallId);
  const citation = [...observation.matchAll(/\[@([a-zA-Z0-9]{6})\]/gu)]
    .find(([, ref]) => CitationRefSchema.safeParse(ref).success)?.[0];
  if (!citation) failContract(`工具结果 ${toolCallId} 没有可引用的真实来源`);
  return citation;
}

function buildToolCallFrames(model, step, messages) {
  const call = resolveToolCall(step, messages);
  const encodedArguments = JSON.stringify(call.arguments);
  const splitAt = Math.max(1, Math.floor(encodedArguments.length / 2));
  const firstArguments = encodedArguments.slice(0, splitAt);
  const secondArguments = encodedArguments.slice(splitAt);
  const id = `chatcmpl-deterministic-${step.id}`;
  const created = 1;
  const frames = [
    sseFrame({ id, object: 'chat.completion.chunk', created, model, choices: [{ index: 0, delta: { role: 'assistant', ...(step.citeToolResult ? { content: `Orchard source ${citationFromTool(messages, step.citeToolResult)}` } : {}) }, finish_reason: null }] }),
    sseFrame({ id, object: 'chat.completion.chunk', created, model, choices: [{ index: 0, delta: { tool_calls: [{ index: 0, id: call.id, type: 'function', function: { name: call.name, arguments: firstArguments } }] }, finish_reason: null }] }),
  ];
  if (secondArguments.length > 0) {
    frames.push(sseFrame({ id, object: 'chat.completion.chunk', created, model, choices: [{ index: 0, delta: { tool_calls: [{ index: 0, function: { arguments: secondArguments } }] }, finish_reason: null }] }));
  }
  frames.push(
    sseFrame({ id, object: 'chat.completion.chunk', created, model, choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }] }),
    'data: [DONE]\n\n',
  );
  return frames;
}

function buildTextFrames(model, step) {
  const id = `chatcmpl-deterministic-${step.id}`;
  return [
    ...(step.reasoning ? [sseFrame({ id, object: 'chat.completion.chunk', created: 1, model, choices: [{ index: 0, delta: { role: 'assistant', reasoning_content: step.reasoning }, finish_reason: null }] })] : []),
    sseFrame({ id, object: 'chat.completion.chunk', created: 1, model, choices: [{ index: 0, delta: { role: 'assistant', content: step.content }, finish_reason: null }] }),
    sseFrame({ id, object: 'chat.completion.chunk', created: 1, model, choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] }),
    'data: [DONE]\n\n',
  ];
}

function validateScript(sessionId, steps) {
  requireNonEmptyString(sessionId, 'sessionId');
  if (!Array.isArray(steps) || steps.length === 0) failContract(`会话 ${sessionId} 没有脚本步骤`);
  const ids = new Set();
  for (const step of steps) {
    if (!isRecord(step) || !['tool_call', 'assistant_text', 'http_error'].includes(step.kind)) {
      failContract(`会话 ${sessionId} 包含无效脚本步骤`);
    }
    requireNonEmptyString(step.id, `会话 ${sessionId} 的 step.id`);
    if (step.hold !== undefined) {
      requireNonEmptyString(step.hold, `会话 ${sessionId} 的 hold`);
    }
    if (ids.has(step.id)) failContract(`会话 ${sessionId} 的 step.id 重复: ${step.id}`);
    ids.add(step.id);
    if (step.citeToolResult !== undefined) requireNonEmptyString(step.citeToolResult, 'citeToolResult');
    if (step.kind === 'http_error') {
      if (![400, 429].includes(step.status)) failContract('仅模拟请求失败或限流');
      continue;
    }
    if (step.kind === 'assistant_text') {
      if (step.reasoning !== undefined) requireNonEmptyString(step.reasoning, 'reasoning');
      if (step.afterProcess) {
        requireNonEmptyString(step.afterProcess.sourceToolCallId, 'sourceToolCallId');
        requirePositiveSafeInteger(step.afterProcess.maxWaits, 'maxWaits');
        requirePositiveSafeInteger(step.afterProcess.waitTimeoutMs, 'waitTimeoutMs');
      }
      requireNonEmptyString(step.content, `会话 ${sessionId} 的文本响应`);
      continue;
    }
    requireNonEmptyString(step.name, `会话 ${sessionId} 的工具名`);
    if (!isRecord(step.arguments) || !['fixed', 'process_from_tool_result'].includes(step.arguments.kind)) {
      failContract(`会话 ${sessionId} 的工具参数来源无效`);
    }
    if (step.arguments.kind === 'fixed' && !isRecord(step.arguments.value)) {
      failContract(`会话 ${sessionId} 的固定工具参数必须是对象`);
    }
    if (step.arguments.kind === 'process_from_tool_result') {
      if (step.name !== 'process') failContract('真实 handle 只能用于 process 工具');
      requireNonEmptyString(step.arguments.sourceToolCallId, 'sourceToolCallId');
      if (!isRecord(step.arguments.action)) failContract('process action 必须是对象');
    }
  }
}

function safeErrorStatus(error) {
  if (isRecord(error) && typeof error.statusCode === 'number') return error.statusCode;
  return 400;
}

/**
 * 完整 App E2E 只替换外部模型边界。服务按 URL 中的 session 选择脚本，
 * 不读取提示词来路由，也不把命令、工具输出或认证头写入观察记录。
 */
export async function startDeterministicOpenAiChatServer(
  /** @type {{
   *   sessions: Record<string, DeterministicChatStep[]>,
   *   maxRequestBytes?: number,
   *   maxResponseBytes?: number,
   * }} */ options,
) {
  const maxRequestBytes = requirePositiveSafeInteger(
    options?.maxRequestBytes ?? DETERMINISTIC_OPENAI_MAX_REQUEST_BYTES,
    'maxRequestBytes',
  );
  const maxResponseBytes = requirePositiveSafeInteger(
    options?.maxResponseBytes ?? DETERMINISTIC_OPENAI_MAX_RESPONSE_BYTES,
    'maxResponseBytes',
  );
  const sessions = new Map();
  for (const [sessionId, steps] of Object.entries(options?.sessions ?? {})) {
    let scriptSnapshot;
    try {
      // harness 启动后不能再受调用方修改脚本对象影响，否则同一场景可能随时序得到不同响应。
      scriptSnapshot = globalThis.structuredClone(steps);
    } catch {
      failContract(`会话 ${sessionId} 的脚本必须是可复制的纯数据`);
    }
    validateScript(sessionId, scriptSnapshot);
    sessions.set(sessionId, { steps: scriptSnapshot, cursor: 0, inFlight: false, waitCount: 0 });
  }
  if (sessions.size === 0) failContract('至少需要一个会话脚本');

  const observations = [];
  const holds = new Map();
  const holdArrivals = new Map();
  let closing = false;

  function holdKey(sessionId, holdId) {
    return `${sessionId}\u0000${holdId}`;
  }

  async function waitAtHold(sessionId, holdId) {
    const key = holdKey(sessionId, holdId);
    if (holds.has(key)) failContract(`hold 已在等待: ${sessionId}/${holdId}`);
    await new Promise((resolve) => {
      holds.set(key, resolve);
      holdArrivals.get(key)?.resolve();
      holdArrivals.delete(key);
    });
  }

  const server = createServer(async (request, response) => {
    const sessionId = parseSessionPath(request.url ?? '/');
    if (request.method !== 'POST' || !sessionId || !sessions.has(sessionId)) {
      response.writeHead(404, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ error: { code: 'not_found' } }));
      return;
    }

    const contentType = request.headers['content-type'] ?? '';
    if (!contentType.toLowerCase().startsWith('application/json')) {
      response.writeHead(415, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ error: { code: 'unsupported_media_type' } }));
      return;
    }

    const session = sessions.get(sessionId);
    if (session.inFlight) {
      // 每个 session 的脚本游标是串行事实。明确拒绝重入，避免两个请求重复消费同一步。
      response.writeHead(409, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ error: { code: 'session_request_in_flight' } }));
      return;
    }
    session.inFlight = true;
    const sequence = session.cursor;
    try {
      const { body: rawBody, requestBytes } = await readJsonRequest(request, maxRequestBytes);
      const body = validateChatRequest(rawBody);
      const scripted = session.steps[sequence];
      if (!scripted) failContract(`会话 ${sessionId} 收到超出脚本的第 ${sequence + 1} 次请求`);
      const step = scripted.afterProcess ? resolveProcessCompletion(scripted, body.messages, session.waitCount) : scripted;
      if (step.kind === 'assistant_text' && step.expectToolObservation) {
        const { id, includes } = step.expectToolObservation;
        if (!readToolMessageContent(body.messages, id).includes(includes))
          failContract(`工具结果 ${id} 未包含预期提示`);
      }

      observations.push(Object.freeze({
        sessionId,
        sequence,
        // 本机收到请求的时刻。运行开始后才会请求模型，场景用它作“这一轮已经开始”的可靠时间点。
        receivedAt: Date.now(),
        requestBytes,
        messageCount: body.messages.length,
        toolCount: body.tools.length,
        toolNames: Object.freeze(body.tools.flatMap(tool =>
          isRecord(tool) && isRecord(tool.function) && typeof tool.function.name === 'string'
            ? [tool.function.name]
            : [])),
        latestRole: body.messages.at(-1)?.role,
        responseKind: step.kind,
        state: step.hold ? 'held' : 'responded',
      }));

      if (step.hold) await waitAtHold(sessionId, step.hold);
      if (closing) {
        response.writeHead(503, { 'content-type': 'application/json' });
        response.end(JSON.stringify({ error: { code: 'server_closing' } }));
        return;
      }

      // 失败也要推进脚本，才能让自动重试和手动恢复经过真实的 Provider 错误处理。
      if (step.kind === 'http_error') {
        session.cursor += 1;
        response.writeHead(step.status, { 'content-type': 'application/json' });
        response.end(JSON.stringify({ error: { message: '合成请求失败', code: step.status === 429 ? 'rate_limit_exceeded' : 'invalid_request_error' } }));
        return;
      }
      let frames;
      if (step.kind === 'tool_call') {
        frames = buildToolCallFrames(body.model, step, body.messages);
      } else if (step.citeToolResult) {
        const citation = citationFromTool(body.messages, step.citeToolResult);
        frames = buildTextFrames(body.model, { ...step, content: `${step.content} ${citation}` });
      } else {
        frames = buildTextFrames(body.model, step);
      }
      const responseBytes = Buffer.byteLength(frames.join(''), 'utf8');
      if (responseBytes > maxResponseBytes) failContract('脚本响应超过大小上限');

      if (step === scripted) {
        session.cursor += 1;
        session.waitCount = 0;
      } else {
        session.waitCount += 1;
      }
      response.writeHead(200, {
        'content-type': 'text/event-stream; charset=utf-8',
        'cache-control': 'no-cache',
        connection: 'keep-alive',
      });
      for (const frame of frames) response.write(frame);
      response.end();
    } catch (error) {
      if (response.headersSent || response.destroyed) return;
      response.writeHead(safeErrorStatus(error), { 'content-type': 'application/json' });
      response.end(JSON.stringify({ error: { code: error.processContractCode ?? 'contract_violation' } }));
    } finally {
      session.inFlight = false;
    }
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.off('error', reject);
      resolve();
    });
  });
  const address = server.address();
  if (!isRecord(address) || typeof address.port !== 'number') failContract('无法读取监听端口');
  const origin = `http://127.0.0.1:${address.port}`;

  return Object.freeze({
    origin,
    apiBaseFor(sessionId) {
      if (!sessions.has(sessionId)) failContract(`未知会话: ${sessionId}`);
      return `${origin}/sessions/${encodeURIComponent(sessionId)}/v1`;
    },
    observations() {
      return observations.map(observation => ({ ...observation }));
    },
    waitUntilHeld(sessionId, holdId) {
      const key = holdKey(sessionId, holdId);
      if (holds.has(key)) return Promise.resolve();
      if (closing) return Promise.reject(new Error('deterministic model server is closing'));
      return new Promise((resolve, reject) => {
        holdArrivals.set(key, { resolve, reject });
      });
    },
    release(sessionId, holdId) {
      const key = holdKey(sessionId, holdId);
      const resolve = holds.get(key);
      if (!resolve) failContract(`hold 尚未进入等待: ${sessionId}/${holdId}`);
      holds.delete(key);
      resolve();
    },
    assertComplete() {
      for (const [sessionId, session] of sessions) {
        if (session.cursor !== session.steps.length) {
          failContract(`会话 ${sessionId} 仅完成 ${session.cursor}/${session.steps.length} 个步骤`);
        }
      }
    },
    async close() {
      closing = true;
      for (const resolve of holds.values()) resolve();
      for (const arrival of holdArrivals.values()) {
        arrival.reject(new Error('deterministic model server closed before hold arrival'));
      }
      holds.clear();
      holdArrivals.clear();
      await new Promise((resolve, reject) => {
        server.close((error) => error ? reject(error) : resolve());
        server.closeAllConnections?.();
      });
    },
  });
}

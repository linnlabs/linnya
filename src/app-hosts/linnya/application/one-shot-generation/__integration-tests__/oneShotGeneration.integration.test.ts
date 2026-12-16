import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inspect } from 'node:util';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createScriptedInferenceHarness, type ScriptedInferenceScript } from '@linnlabs/linnkit/testkit';
import type { CanonicalLlmUsage } from '@linnlabs/linnkit/contracts';
import { createAiSdkLanguageModelRegistry } from '@linnlabs/linnkit-provider-ai-sdk';
import type { OneShotGenerationRequest } from '@app/schemas';
import { buildModelInferenceRoute } from '@app/schemas/model-inference';
import { DatabaseService } from 'src/electron-main/services/database';
import { TextGenerationFailure } from 'src/domains/model-inference';
import { modelCatalog, type ModelConfig } from 'src/domains/model-catalog';
import { createInMemoryProviderOutboundDiagnostics } from 'src/domains/provider-diagnostics/features/provider-outbound';
import { Logger } from 'src/shared/logger';
import { createDefaultHostInferencePort } from '../../../adapters/inference';
import { createWorkspaceOneShotGeneration, type OneShotProgress } from '..';

const modelId = 'scripted-test-model';
const model: ModelConfig = {
  id: modelId, model_name: modelId, catalog_source: 'user', capabilities: ['chat'],
  ui_visibility: ['user'], display_name: 'Test', description: '',
};
const request: OneShotGenerationRequest = {
  modelId, purpose: 'writing', input: { instruction: '私有指令', contextBefore: '前', contextAfter: '后' },
};
const usage: CanonicalLlmUsage = {
  inputTokens: 10, outputTokens: 4, reasoningTokens: 2, cacheReadTokens: 3, cacheWriteTokens: 1,
  source: 'provider-response-usage', confidence: 'actual',
};
let directory: string;
let database: DatabaseService;
beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'linnya-one-shot-'));
  database = new DatabaseService(join(directory, 'workspace.sqlite'));
  database.initialize();
  vi.spyOn(modelCatalog, 'getModel').mockReturnValue(undefined);
});
afterEach(() => {
  vi.restoreAllMocks();
  database.close();
  rmSync(directory, { recursive: true, force: true });
});

function open(script: ScriptedInferenceScript) {
  const ai = createScriptedInferenceHarness(script);
  const generation = createWorkspaceOneShotGeneration(database.getDb(), ai.getInferencePort());
  return { ai, ...generation };
}

function totals() {
  return database.getDb().prepare('SELECT * FROM one_shot_usage ORDER BY purpose').all();
}

describe('一次性生成（真实 Workspace 与文字推理装配）', () => {
  it('翻译沿用主模型档位时，实际 SDK 请求只发送目标模型支持的思考参数', async () => {
    const bodies: unknown[] = [];
    const inference = createDefaultHostInferencePort({
      credential_resolver: { resolve: async () => ({ profile: 'bearer', secret: 'fixture-secret' }) },
      resolve_provider_connection_id: () => undefined,
      outbound_diagnostics: createInMemoryProviderOutboundDiagnostics(),
      // 仅拦截 SDK 最终发出的 HTTP 请求，覆盖从用途输入到供应商参数的完整投影。
      language_models: createAiSdkLanguageModelRegistry(async (input, init) => {
        bodies.push(await new Request(input, init).json());
        return new Response('data: {"choices":[{"index":0,"delta":{"content":"你好"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n', {
          headers: { 'content-type': 'text/event-stream' },
        });
      }),
    });
    const { runOneShot } = createWorkspaceOneShotGeneration(database.getDb(), inference);
    vi.spyOn(modelCatalog, 'getInferenceRouteProfileId').mockReturnValue('openai_chat');
    async function translate(target: string, reasoning?: ModelConfig['reasoning']) {
      vi.mocked(modelCatalog.getModel).mockImplementation(id => id === target ? {
        ...model, id, model_name: target, reasoning,
        inference_route: buildModelInferenceRoute({
          profile_id: 'openai_chat', endpoint_id: 'fixture', endpoint_model_id: target,
          base_url: 'https://fixture.invalid/v1', auth_profile: 'bearer',
          input_support: { user_image: false, tool_result_image: false },
          usage: { response_usage: 'provider_reported_optional' }, continuation: { tool_replay: 'optional' },
        }),
      } : undefined);
      expect(await runOneShot({
        purpose: 'translation', modelId: target, reasoningEffort: 'xhigh',
        input: { text: 'Hello', targetLanguage: '中文' },
      })).toMatchObject({ type: 'result', text: '你好' });
    }
    await translate('gpt-4o-mini');
    await translate('gpt-5.2', { supported_efforts: ['low', 'medium'] });
    expect(bodies).toHaveLength(2);
    expect.soft(bodies[0]).not.toHaveProperty('reasoning_effort');
    expect.soft(bodies[1]).toMatchObject({ reasoning_effort: 'medium' });
  });

  it('五种用途按结构化数据组装消息和整理正文，不创建会话、运行或历史', async () => {
    vi.mocked(modelCatalog.getModel).mockReturnValue({ ...model, reasoning: { supported_efforts: ['off', 'low'] } });
    const cases: Array<{ request: OneShotGenerationRequest; output: string; result: string; data: string[] }> = [
      {
        request: { modelId, purpose: 'autocomplete', input: {
          contextBefore: '前文', contextAfter: '后文', completionLengthHint: '半句',
          intent: { key: 'list_next_item', confidence: 0.9, constraints: ['继续编号'] },
          recentRejections: [{ suggestionText: '不要重复', userContinuedWith: '改写开头' }],
          behaviorSummary: { totalEvents: 2, totalInsertedChars: 7, totalDeletedChars: 1, hasLargeRecentDelete: true },
        } },
        output: '思考： 补全\n\n\n段落 ', result: '补全\n\n段落',
        data: ['前文', '后文', '半句', 'list_next_item', '90%', '继续编号', '不要重复', '改写开头', 'Inserted: 7', 'Large deletion'],
      },
      { request, output: '  正文\n', result: '  正文\n', data: ['前', '私有指令', '后'] },
      {
        request: { modelId, purpose: 'translation', input: { text: '00:12 Bear', targetLanguage: '中文', glossary: { Bear: '小熊' } } },
        output: '翻译如下：00:12 小熊', result: '00:12 小熊', data: ['00:12 Bear', '中文', 'Bear → 小熊'],
      },
      {
        request: { modelId, purpose: 'audio_summary', input: { transcript: '00:01 会议', userNotes: '关注时间' } },
        output: 'Here is the summary: 会议纪要', result: '会议纪要', data: ['00:01 会议', '<user_notes>\n关注时间'],
      },
      {
        request: { modelId, purpose: 'conversation_title', reasoningEffort: 'off', input: { userText: '开通\n  知识库' } },
        output: '标题：“知识库配置。”\n额外说明', result: '知识库配置', data: ['<user_message>\n开通 知识库'],
      },
    ];
    const { ai, runOneShot } = open(cases.map(({ output }) => ({ contentChunks: [output], canonicalUsage: usage })));
    for (const [index, item] of cases.entries()) {
      expect(await runOneShot(item.request)).toEqual({ type: 'result', text: item.result, truncated: false });
      const call = ai.getCalls()[index];
      expect(call?.request.tools).toEqual([]);
      const user = call?.messages.find(m => m.role === 'user');
      const block = user?.content[0];
      if (block?.type !== 'text') throw new Error('未收到用户文本');
      for (const value of item.data) expect(block.text).toContain(value);
    }
    expect(ai.getCalls()[cases.length - 1]?.request.sampling.reasoning_effort).toBe('none');
    expect(totals()).toHaveLength(5);
    for (const row of totals()) expect(row).toMatchObject({ calls: 1, successes: 1, known_cost_usd: null, unpriced_calls: 1 });
    for (const table of ['conversations', 'runs', 'events', 'engine_checkpoints', 'agent_run_costs']) {
      expect(database.getDb().prepare(`SELECT * FROM ${table}`).all()).toEqual([]);
    }
  });

  it('写作结束时补发正文末尾的小于号，未闭合思考段内的尾字符仍不可见', async () => {
    const { streamOneShot } = open([
      { contentChunks: ['公式 a ', '<'] },
      { contentChunks: ['正文<thi', 'nk>私有推理</th'] },
    ]);
    const progress: OneShotProgress[] = [];
    expect(await streamOneShot(request, event => progress.push(event))).toEqual({
      type: 'result', text: '公式 a <', truncated: false,
    });
    expect(progress).toEqual([{ type: 'delta', text: '公式 a ' }, { type: 'delta', text: '<' }]);

    const hidden: OneShotProgress[] = [];
    expect(await streamOneShot(request, event => hidden.push(event))).toEqual({
      type: 'result', text: '正文', truncated: false,
    });
    expect(hidden).toEqual([{ type: 'delta', text: '正文' }]);
  });

  it('只输出思考和暂存字符后断流，可重试且全流分片拼接为完整正文，分别累计两次用量和费用', async () => {
    vi.mocked(modelCatalog.getModel).mockReturnValue({
      ...model,
      token_pricing: { currency: 'USD', unit: 'per_1m_tokens', input: 10, output: 20, cacheRead: 1, cacheWrite: 5, reasoning: 30 },
    });
    const { ai, streamOneShot } = open([
      { contentChunks: ['<thi', 'nk>隐藏</think><t'], canonicalUsage: usage,
        throwAfterEvents: new TextGenerationFailure('transport', 'stream_closed', true, '私有正文') },
      { thoughtDeltas: ['隐藏推理'], contentChunks: ['新<T', 'HINK>隐藏</th', 'ink>文<think>隐藏</think>本', '<', '3</th'],
        canonicalUsage: usage, finishReason: 'length' },
    ]);
    const progress: OneShotProgress[] = [];
    const terminal = await streamOneShot(request, event => progress.push(event));
    expect(progress).toEqual([
      { type: 'delta', text: '新' },
      { type: 'delta', text: '文本' }, { type: 'delta', text: '<3' }, { type: 'delta', text: '</th' },
    ]);
    expect(progress.map(delta => delta.text).join('')).toBe('新文本<3</th');
    expect(terminal).toEqual({ type: 'result', text: '新文本<3</th', truncated: true });
    expect(new Set(ai.getCalls().map(call => call.request.invocation.trace_id)).size).toBe(1);
    expect(totals()).toMatchObject([{
      purpose: 'writing', model_id: modelId, calls: 2, successes: 1, failures: 1, cancellations: 0,
      input_tokens: 20, output_tokens: 8, cache_read_tokens: 6, cache_write_tokens: 2, reasoning_tokens: 4,
      known_cost_usd: expect.closeTo(0.000496, 9), unpriced_calls: 0,
    }]);
  });

  it('同一用途与模型混合上报实际和估算用量时，只累计可计价的费用', async () => {
    const pricedModel: ModelConfig = {
      ...model, token_pricing: { currency: 'USD', unit: 'per_1m_tokens', input: 10, output: 20 },
    };
    const actual = { ...usage, cacheReadTokens: 0, cacheWriteTokens: 0, reasoningTokens: 0 };
    const estimated = { ...actual, source: 'local-estimate', confidence: 'estimate' } as const;
    const { runOneShot } = open([actual, actual, estimated, actual].map(canonicalUsage => ({
      contentChunks: ['完成'], canonicalUsage,
    })));
    const info = vi.spyOn(Logger.prototype, 'info');
    // 第一次尚无报价。补齐价格后同一桶内仍可能收到估算量，不能覆盖或重复计入已知金额。
    for (const target of [model, pricedModel, pricedModel, pricedModel]) {
      vi.mocked(modelCatalog.getModel).mockReturnValue(target);
      expect(await runOneShot(request)).toMatchObject({ type: 'result' });
    }
    expect(totals()).toMatchObject([{
      calls: 4, successes: 4, unpriced_calls: 2, input_tokens: 40, output_tokens: 16,
      known_cost_usd: expect.closeTo(0.00036, 9),
    }]);
    // 累计表分不出单次调用，日志必须能查到每一次，且不带正文。
    const calls = info.mock.calls.filter(([, data]) => inspect(data).includes(request.purpose));
    expect(calls).toHaveLength(4);
    expect(calls[0]?.[1]).toMatchObject({ modelId, outcome: 'success', inputTokens: 10, outputTokens: 4 });
    expect(inspect(calls)).not.toContain(request.input.instruction);
  });

  it('尚未交付正文时可重试失败最多再请求两次，失败日志不含正文', async () => {
    const warn = vi.spyOn(Logger.prototype, 'warn');
    const { ai, streamOneShot } = open(() => ({ failure: { kind: 'provider', code: 'busy', retryable: true } }));
    const progress = vi.fn();
    expect(await streamOneShot(request, progress)).toMatchObject({ type: 'failure', kind: 'provider', code: 'busy' });
    expect(ai.getCalls()).toHaveLength(3);
    expect(progress).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({
      purpose: request.purpose, modelId, code: 'busy', kind: 'provider', durationMs: expect.any(Number),
    }));
    expect(JSON.stringify(warn.mock.calls)).not.toContain(request.input.instruction);
    expect(totals()).toMatchObject([{ calls: 3, failures: 3, unpriced_calls: 3 }]);
  });

  it('失败诊断与用量保留分类和计数，不保存请求、回复、文件路径或凭据', async () => {
    const file = '/private/example/confidential-note.md';
    const key = 'example-private-credential';
    const answer = '未公开的生成结果';
    const logs = (['debug', 'info', 'warn', 'error'] as const).map(level => vi.spyOn(Logger.prototype, level));
    const { runOneShot } = open([{
      contentChunks: [answer],
      canonicalUsage: { ...usage, rawUsage: { file, key } },
      throwAfterEvents: new TextGenerationFailure('provider', 'provider_rejected', false, `${file} ${key} ${answer}`),
    }]);
    const failure = await runOneShot({ ...request, input: { ...request.input, contextBefore: file } });
    expect(failure).toMatchObject({ type: 'failure', code: 'provider_rejected' });
    const rows = totals();
    expect(rows).toMatchObject([{ failures: 1, input_tokens: 10 }]);
    // JSON 序列化会丢失 Error.message，直接检查日志参数，防止把原始异常透传给 logger。
    const recorded = inspect([logs.map(log => log.mock.calls), rows, failure], { depth: null, maxStringLength: null });
    expect(recorded).toContain('provider_rejected');
    for (const value of [request.input.instruction, answer, file, key]) expect(recorded).not.toContain(value);
  });

  it('记账写入失败时终止且不重复请求模型，日志留下可排查的错误类型', async () => {
    const warn = vi.spyOn(Logger.prototype, 'warn');
    const { ai, runOneShot } = open([{ contentChunks: ['正文'], canonicalUsage: usage }]);
    database.getDb().exec('DROP TABLE one_shot_usage');
    expect(await runOneShot(request)).toMatchObject({ type: 'failure', kind: 'protocol', code: 'generation_failed' });
    expect(ai.getCalls()).toHaveLength(1);
    expect(warn).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ unexpected: 'SqliteError:SQLITE_ERROR' }));
  });

  it('进程内等待完整结果时，中途断流可以重试且只返回成功尝试的正文', async () => {
    const { ai, runOneShot } = open([
      { contentChunks: ['未完成的正文'], throwAfterEvents: new TextGenerationFailure('transport', 'stream_closed', true, '中断') },
      { contentChunks: ['完整正文'] },
    ]);
    expect(await runOneShot(request)).toEqual({ type: 'result', text: '完整正文', truncated: false });
    expect(ai.getCalls()).toHaveLength(2);
    expect(totals()).toMatchObject([{ calls: 2, failures: 1, successes: 1 }]);
  });

  it('已进入重试退避后取消，不再发起或计入下一次请求', async () => {
    const controller = new AbortController();
    const { ai, runOneShot } = open([{ failure: { kind: 'transport', code: 'stream_closed', retryable: true } }]);
    const pending = runOneShot(request, controller.signal);
    // 失败记账完成后才进入退避，避免把取消在途推理当作取消等待。
    await vi.waitFor(() => expect(totals()).toMatchObject([{ failures: 1 }]));
    controller.abort();
    const terminal = await pending;
    expect(terminal).toMatchObject({ type: 'failure', code: 'request_aborted' });
    expect(ai.getCalls()).toHaveLength(1);
    expect(totals()).toMatchObject([{ calls: 1, failures: 1, cancellations: 0 }]);
  });

  it('拒绝无效输入或未配置的模型，不记作上游调用', async () => {
    const { runOneShot } = createWorkspaceOneShotGeneration(database.getDb());
    expect(await runOneShot({ ...request, input: { ...request.input, instruction: ' ' } })).toMatchObject({ kind: 'invalid_request' });
    expect(await runOneShot(request)).toMatchObject({ kind: 'model_unavailable', code: 'inference.model_not_found' });
    const offline = createWorkspaceOneShotGeneration(database.getDb(), null);
    vi.mocked(modelCatalog.getModel).mockClear();
    expect(await offline.runOneShot(request)).toMatchObject({ kind: 'model_unavailable', code: 'catalog_unavailable' });
    expect(modelCatalog.getModel).not.toHaveBeenCalled();
    expect(totals()).toEqual([]);
  });

  it('内容过滤与供应商拒绝均以失败收尾，不交付完整结果或重试', async () => {
    const { runOneShot, streamOneShot, ai } = open([
      { contentChunks: ['<t'], finishReason: 'content_filter', canonicalUsage: usage },
      { failure: { kind: 'provider', code: 'invalid_prompt', retryable: false } },
    ]);
    const progress = vi.fn();
    expect(await streamOneShot(request, progress)).toMatchObject({ type: 'failure', kind: 'content_filter' });
    expect(progress).not.toHaveBeenCalled();
    expect(await runOneShot(request)).toMatchObject({ type: 'failure', kind: 'provider', code: 'invalid_prompt' });
    expect(ai.getCalls()).toHaveLength(2);
    expect(totals()).toMatchObject([{ failures: 2, input_tokens: 10, unpriced_calls: 2 }]);
  });

  it('取消进行中的补全中止推理，已报告的用量仍入账，取消后不重试', async () => {
    const controller = new AbortController();
    const { ai, streamOneShot } = open([{ contentChunks: ['建议'], canonicalUsage: usage }]);
    const terminal = await streamOneShot({
      modelId, purpose: 'autocomplete', input: { contextBefore: '上文', contextAfter: '', completionLengthHint: '一句' },
    }, () => controller.abort(), controller.signal);
    expect(terminal).toMatchObject({ type: 'failure', code: 'request_aborted' });
    expect(ai.getCalls()[0]?.request.signal?.aborted).toBe(true);
    expect(totals()).toMatchObject([{ calls: 1, cancellations: 1, failures: 0, input_tokens: 10, unpriced_calls: 1 }]);
  });
});

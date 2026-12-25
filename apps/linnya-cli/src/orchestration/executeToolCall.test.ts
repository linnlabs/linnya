import { createHash } from 'node:crypto';
import { readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LINNYA_CLI_EXIT, type ConversationControlClient } from '../definitions/cli';
import { exitCodeForError } from '../functions/projectCliError';
import { ConversationControlCommandRequestSchema } from '@app/schemas';
import { createHttpConversationControlClient } from '../adapters/httpConversationControlClient';
import { createClient as clientFixture } from './conversationClient.fixture';
import { executeToolCall } from './executeToolCall';

const imageBytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);
const sha256 = createHash('sha256').update(imageBytes).digest('hex');
const conversationId = `conversation-cli-attachment-${process.pid}`;
const attachment = {
  id: 'read-file-pdf-page:1',
  kind: 'image' as const,
  assetId: 'asset-page-1',
  mediaType: 'image/jpeg' as const,
  byteLength: imageBytes.byteLength,
  width: 1087,
  height: 1536,
  sha256,
};

afterEach(async () => {
  await rm(path.join(os.tmpdir(), 'linnya-cli', 'attachments', conversationId), { recursive: true, force: true });
});

function createClient(reads: unknown[]): ConversationControlClient['execute'] {
  return async request => {
    if (request.command === 'tools' && request.action === 'call') {
      return {
        schema_version: 1, ok: true, command: 'tools', action: 'call', tool_name: 'read_file',
        conversation_reused: false,
        receipt: {
          conversation_id: conversationId, user_message_id: 'message-1', turn_id: 'turn-1', run_id: 'run-1',
          execution_id: 'execution-1', agent_id: 'default', accepted_at: 1,
        },
      };
    }
    if (request.command === 'tools' && request.action === 'read_attachment') {
      reads.push(request);
      return {
        schema_version: 1, ok: true, command: 'tools', action: 'read_attachment',
        attachment, content_base64: imageBytes.toString('base64'),
      };
    }
    if (request.command === 'status') {
      return {
        schema_version: 1, ok: true, command: 'status', conversation_id: conversationId,
        run: {
          conversation_id: conversationId, run_id: 'run-1', turn_id: 'turn-1', execution_id: 'execution-1',
          agent_id: 'default', status: 'completed', started_at: 1, updated_at: 2, terminal_at: 2,
          command_approvals: [], result_available: false,
        },
      };
    }
    if (request.command === 'messages') {
      return {
        schema_version: 1, ok: true, command: 'messages', status: 'ready', conversation_id: conversationId,
        messages: [{
          message_id: 'tool-message-1', conversation_id: conversationId, turn_id: 'turn-1', sort_seq: 2,
          timestamp: 2, content: 'PDF page rendered', attachments: [attachment], merge_key: 'tool:run-1:call-1',
          presentation: null, run_id: 'run-1', role: 'assistant', message_type: 'tool_calls',
          payload: {
            tool_call_id: 'call-1', tool_name: 'read_file', status: 'success', phase: 'complete',
            args: { locator: 'file:///tmp/report.pdf', view: 'page_image', pages: '1' },
            data: { attachment_status: 'attached' }, started_at: 1, completed_at: 2,
          },
        }],
        has_more_before: false, has_more_after: false, revision: 2,
      };
    }
    throw new Error(`unexpected command ${request.command}`);
  };
}

describe('executeToolCall', () => {
  it('工具结果带图片时读取已复核的原件，写成本地文件并在输出里给出路径', async () => {
    const reads: unknown[] = [];
    const result = await executeToolCall({
      client: clientFixture(createClient(reads)),
      request: {
        schema_version: 1, command: 'tools', action: 'call', tool_name: 'read_file', project_id: 'project-1',
        args: { locator: 'file:///tmp/report.pdf', view: 'page_image', pages: '1' },
      },
      intervalMs: 1,
      timeoutMs: 1000,
      sleep: async () => undefined,
    });

    expect(reads).toEqual([expect.objectContaining({
      conversation_id: conversationId, message_id: 'tool-message-1', attachment_id: attachment.id,
    })]);
    expect(result.attachment_files).toEqual([{
      id: attachment.id, media_type: 'image/jpeg', width: 1087, height: 1536,
      path: path.join(os.tmpdir(), 'linnya-cli', 'attachments', conversationId, `${sha256}.jpg`),
    }]);
    expect([...await readFile(result.attachment_files![0]!.path)]).toEqual([...imageBytes]);
  });
});

describe('executeToolCall：运行没有正常完成', () => {
  const pluginUpgradeReason =
    '[plugin-runtime] 插件 canvas 正在执行 安装/升级，当前 agent run 已取消，请重新发起请求以使用最新插件状态。';

  function callUntilTerminal(run: { status: 'cancelled' | 'failed'; error?: { code: string; message: string; recoverable: boolean } }) {
    const execute: ConversationControlClient['execute'] = async request => {
      if (request.command === 'tools' && request.action === 'call') {
        return {
          schema_version: 1, ok: true, command: 'tools', action: 'call', tool_name: 'write_file',
          conversation_reused: false,
          receipt: {
            conversation_id: conversationId, user_message_id: 'message-1', turn_id: 'turn-1', run_id: 'run-3',
            execution_id: 'execution-3', agent_id: 'default', accepted_at: 1,
          },
        };
      }
      if (request.command === 'status') {
        return {
          schema_version: 1, ok: true, command: 'status', conversation_id: conversationId,
          run: {
            conversation_id: conversationId, run_id: 'run-3', turn_id: 'turn-1', execution_id: 'execution-3',
            agent_id: 'default', status: run.status, started_at: 1, updated_at: 2, terminal_at: 2,
            command_approvals: [], result_available: false,
            ...(run.error ? { error: run.error } : {}),
          },
        };
      }
      throw new Error(`unexpected command ${request.command}`);
    };
    return executeToolCall({
      client: clientFixture(execute),
      request: {
        schema_version: 1, command: 'tools', action: 'call', tool_name: 'write_file', project_id: 'project-1',
        args: { locator: 'workspace:/a.md', content: 'x' },
      },
      intervalMs: 1,
      timeoutMs: 1000,
      sleep: async () => undefined,
    });
  }

  it('插件安装或升级取消了运行时报 run_cancelled，保留原因，能否重试沿用 Host 的 recoverable', async () => {
    await expect(callUntilTerminal({
      status: 'cancelled',
      error: { code: 'RUN_CANCELLED', message: pluginUpgradeReason, recoverable: false },
    })).rejects.toMatchObject({
      name: 'LinnyaCliError', code: 'run_cancelled', message: pluginUpgradeReason, retryable: false, command: 'tools',
    });
    await expect(callUntilTerminal({
      status: 'cancelled',
      error: { code: 'RUN_CANCELLED', message: 'cancelled for restart', recoverable: true },
    })).rejects.toMatchObject({ code: 'run_cancelled', retryable: true });
  });

  it('被 stop 停下、Host 没给原因时仍报 run_cancelled，并以状态冲突退出', async () => {
    await expect(callUntilTerminal({ status: 'cancelled' })).rejects.toMatchObject({
      code: 'run_cancelled', message: 'Tool run was cancelled', retryable: false,
    });
    expect(exitCodeForError('run_cancelled')).toBe(LINNYA_CLI_EXIT.conflict);
  });

  it('运行失败仍是内部错误', async () => {
    await expect(callUntilTerminal({
      status: 'failed',
      error: { code: 'TOOL_CRASHED', message: 'tool node crashed', recoverable: false },
    })).rejects.toMatchObject({ code: 'internal_error', message: 'tool node crashed', retryable: false });
    expect(exitCodeForError('internal_error')).toBe(LINNYA_CLI_EXIT.internal);
  });
});

describe('已接纳工具的 HTTP 查询', () => {
  afterEach(() => { vi.useRealTimers(); });

  async function call(scenario: 'slow' | 'exit' | 'deadline', calls: string[]) {
    const fixture = clientFixture(createClient([]));
    const client = await createHttpConversationControlClient({
      descriptor: fixture.descriptor,
      requestTimeoutMs: 100,
      fetchImplementation: async (url, init) => {
        if (String(url).endsWith('/handshake')) return Response.json(fixture.handshake);
        const request = ConversationControlCommandRequestSchema.parse(JSON.parse(String(init?.body)));
        const first = !calls.includes(request.command);
        calls.push(request.command);
        if (request.command === 'status' && scenario === 'exit') throw new Error('ECONNREFUSED');
        if ((request.command === 'status' || request.command === 'messages') && first) {
          return new Promise<Response>((_, reject) => {
            init?.signal?.addEventListener('abort', () => reject(init.signal?.reason));
          });
        }
        return Response.json(await fixture.execute(request));
      },
    });
    return executeToolCall({
      client, intervalMs: 10, timeoutMs: scenario === 'deadline' ? 150 : 1000,
      request: { schema_version: 1, command: 'tools', action: 'call', tool_name: 'read_file',
        project_id: 'project-1', args: {} },
      saveAttachment: async () => 'saved',
    });
  }

  it('状态和结果各超时一次后仍能取到同一次执行的结果，不重发工具', async () => {
    vi.useFakeTimers();
    const calls: string[] = [];
    const result = expect(call('slow', calls)).resolves.toMatchObject({ ok: true, run_id: 'run-1' });
    await vi.advanceTimersByTimeAsync(250);
    await result;
    expect(calls).toEqual(['tools', 'status', 'status', 'messages', 'messages', 'tools']);
  });

  it('应用退出后立即报告连接断开', async () => {
    const calls: string[] = [];
    await expect(call('exit', calls)).rejects.toMatchObject({ code: 'stale_connection' });
    expect(calls).toEqual(['tools', 'status']);
  });

  it('状态和消息共用总时限，最后一次请求只等剩余时间', async () => {
    vi.useFakeTimers();
    const calls: string[] = [];
    const result = expect(call('deadline', calls)).rejects.toMatchObject({ code: 'result_unavailable' });
    await vi.advanceTimersByTimeAsync(150);
    await result;
    expect(calls).toEqual(['tools', 'status', 'status', 'messages']);
  });
});

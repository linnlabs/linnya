import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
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

describe('executeToolCall：plugin_cli 的产物换成本机路径', () => {
  it('只列出会话目录里真实存在的文件，并给出会话目录', async () => {
    const conversationDirectory = await mkdtemp(path.join(os.tmpdir(), 'linnya-cli-plugin-files-'));
    try {
      await mkdir(path.join(conversationDirectory, 'slides-exports'), { recursive: true });
      // 导出文件名来自演示稿标题，可以带空格。
      await writeFile(path.join(conversationDirectory, 'slides-exports', '季度 复盘-v3.pptx'), 'pptx');
      const stdout = `${JSON.stringify({
        file: { fileName: '季度 复盘-v3.pptx', locator: 'conversation:/slides-exports/季度 复盘-v3.pptx' },
        previews: ['conversation:/slides-exports/没有写出.jpg'],
        hint: 'Read files under conversation:/slides-exports or conversation:/../escape.jpg',
        escape: 'conversation:/../escape.jpg',
      })}\n`;
      const execute: ConversationControlClient['execute'] = async request => {
        if (request.command === 'tools' && request.action === 'call') {
          return {
            schema_version: 1, ok: true, command: 'tools', action: 'call', tool_name: 'plugin_cli',
            conversation_reused: false, conversation_directory: conversationDirectory,
            receipt: {
              conversation_id: conversationId, user_message_id: 'message-1', turn_id: 'turn-1', run_id: 'run-1',
              execution_id: 'execution-1', agent_id: 'default', accepted_at: 1,
            },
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
              timestamp: 2, content: 'rendered', merge_key: 'tool:run-1:call-1',
              presentation: null, run_id: 'run-1', role: 'assistant', message_type: 'tool_calls',
              payload: {
                tool_call_id: 'call-1', tool_name: 'plugin_cli', status: 'success', phase: 'complete',
                args: { plugin_id: 'slides', argv: ['export', '--presentation', 'deck-1'] },
                data: { plugin_id: 'slides', argv: ['export', '--presentation', 'deck-1'], exit_code: 0, stdout, stderr: '' },
                started_at: 1, completed_at: 2,
              },
            }],
            has_more_before: false, has_more_after: false, revision: 2,
          };
        }
        throw new Error(`unexpected command ${request.command}`);
      };

      const result = await executeToolCall({
        client: clientFixture(execute),
        request: {
          schema_version: 1, command: 'tools', action: 'call', tool_name: 'plugin_cli', project_id: 'project-1',
          args: { plugin_id: 'slides', argv: ['export', '--presentation', 'deck-1'] },
        },
        intervalMs: 1,
        timeoutMs: 1000,
        sleep: async () => undefined,
      });

      expect(result.ok).toBe(true);
      expect(result.conversation_directory).toBe(conversationDirectory);
      // 只有完整字符串值且真实写出的文件算产物：没写出的预览、句子里提到的地址和带 .. 的值都不算。
      expect(result.conversation_files).toEqual([{
        locator: 'conversation:/slides-exports/季度 复盘-v3.pptx',
        path: path.join(conversationDirectory, 'slides-exports', '季度 复盘-v3.pptx'),
      }]);
    } finally {
      await rm(conversationDirectory, { recursive: true, force: true });
    }
  });

  it('core_cli 带回执 conversation_directory 时同样解析 conversation_files', async () => {
    const conversationDirectory = await mkdtemp(path.join(os.tmpdir(), 'linnya-cli-core-files-'));
    try {
      await mkdir(path.join(conversationDirectory, 'document-diffs'), { recursive: true });
      await writeFile(path.join(conversationDirectory, 'document-diffs', 'notes-v1-v2.diff'), '--- a\n+++ b\n');
      const stdout = `${JSON.stringify({
        output: { mode: 'file', filePath: 'conversation:/document-diffs/notes-v1-v2.diff' },
      })}\n`;
      const execute: ConversationControlClient['execute'] = async request => {
        if (request.command === 'tools' && request.action === 'call') {
          return {
            schema_version: 1, ok: true, command: 'tools', action: 'call', tool_name: 'core_cli',
            conversation_reused: false, conversation_directory: conversationDirectory,
            receipt: {
              conversation_id: conversationId, user_message_id: 'message-1', turn_id: 'turn-1', run_id: 'run-2',
              execution_id: 'execution-2', agent_id: 'default', accepted_at: 1,
            },
          };
        }
        if (request.command === 'status') {
          return {
            schema_version: 1, ok: true, command: 'status', conversation_id: conversationId,
            run: {
              conversation_id: conversationId, run_id: 'run-2', turn_id: 'turn-1', execution_id: 'execution-2',
              agent_id: 'default', status: 'completed', started_at: 1, updated_at: 2, terminal_at: 2,
              command_approvals: [], result_available: false,
            },
          };
        }
        if (request.command === 'messages') {
          return {
            schema_version: 1, ok: true, command: 'messages', status: 'ready', conversation_id: conversationId,
            messages: [{
              message_id: 'tool-message-2', conversation_id: conversationId, turn_id: 'turn-1', sort_seq: 2,
              timestamp: 2, content: 'rendered', merge_key: 'tool:run-2:call-2',
              presentation: null, run_id: 'run-2', role: 'assistant', message_type: 'tool_calls',
              payload: {
                tool_call_id: 'call-2', tool_name: 'core_cli', status: 'success', phase: 'complete',
                args: { argv: ['diff', 'workspace:/notes.md', '--out'] },
                data: { argv: ['diff', 'workspace:/notes.md', '--out'], exit_code: 0, stdout, stderr: '' },
                started_at: 1, completed_at: 2,
              },
            }],
            has_more_before: false, has_more_after: false, revision: 2,
          };
        }
        throw new Error(`unexpected command ${request.command}`);
      };

      const result = await executeToolCall({
        client: clientFixture(execute),
        request: {
          schema_version: 1, command: 'tools', action: 'call', tool_name: 'core_cli', project_id: 'project-1',
          args: { argv: ['diff', 'workspace:/notes.md', '--out'] },
        },
        intervalMs: 1,
        timeoutMs: 1000,
        sleep: async () => undefined,
      });

      expect(result.ok).toBe(true);
      expect(result.conversation_directory).toBe(conversationDirectory);
      expect(result.conversation_files).toEqual([{
        locator: 'conversation:/document-diffs/notes-v1-v2.diff',
        path: path.join(conversationDirectory, 'document-diffs', 'notes-v1-v2.diff'),
      }]);
    } finally {
      await rm(conversationDirectory, { recursive: true, force: true });
    }
  });
});

describe('executeToolCall：运行没有正常完成', () => {
  const pluginUpgradeReason =
    '[plugin-runtime] 插件 canvas 正在执行 安装/升级，当前 agent run 已取消，请重新发起请求以使用最新插件状态。';

  function callUntilTerminal(run: { status: 'cancelled' | 'failed'; error?: { code: string; message: string; recoverable: boolean } }) {
    const execute: ConversationControlClient['execute'] = async request => {
      if (request.command === 'tools' && request.action === 'call') {
        return {
          schema_version: 1, ok: true, command: 'tools', action: 'call', tool_name: 'plugin_cli',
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
        schema_version: 1, command: 'tools', action: 'call', tool_name: 'plugin_cli', project_id: 'project-1',
        args: { plugin_id: 'canvas', argv: ['--help'] },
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

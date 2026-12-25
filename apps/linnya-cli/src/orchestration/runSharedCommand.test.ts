import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { ConversationControlToolsRequest } from '@app/schemas';
import { formatCoreCliErrorCode } from '@app/schemas';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ConversationControlClient, ConversationControlConnectionPort } from '../definitions/cli';
import { createClient } from './conversationClient.fixture';
import { runCli } from './runCli';

const directories: string[] = [];
afterEach(async () => {
  for (const directory of directories.splice(0)) await rm(directory, { recursive: true, force: true });
});

type Outcome =
  | { readonly stdout: string; readonly stderr?: string }
  | { readonly error: string; readonly error_code?: string };

/** Host 一次接纳、一次状态、一条工具消息；只有命令的结果由用例给出。 */
function host(outcome: Outcome, conversationDirectory?: string) {
  const calls: ConversationControlToolsRequest[] = [];
  const receipt = {
    conversation_id: 'c1', user_message_id: 'm1', turn_id: 't1', run_id: 'r1', execution_id: 'e1', agent_id: 'default', accepted_at: 1,
  };
  const execute: ConversationControlClient['execute'] = async request => {
    const base = { schema_version: 1, ok: true } as const;
    if (request.command === 'tools') {
      calls.push(request);
      return { ...base, command: 'tools', action: 'call', tool_name: 'core_cli', conversation_reused: false, receipt,
        ...(conversationDirectory && { conversation_directory: conversationDirectory }) };
    }
    if (request.command === 'status') {
      return { ...base, command: 'status', conversation_id: 'c1', run: {
        conversation_id: 'c1', run_id: 'r1', turn_id: 't1', execution_id: 'e1', agent_id: 'default', status: 'completed',
        started_at: 1, updated_at: 2, terminal_at: 2, command_approvals: [], result_available: false } };
    }
    if (request.command !== 'messages') throw new Error(`unexpected command ${request.command}`);
    return { ...base, command: 'messages', status: 'ready', conversation_id: 'c1', has_more_before: false, has_more_after: false, revision: 1,
      messages: [{
        message_id: 'tool-1', conversation_id: 'c1', turn_id: 't1', sort_seq: 1, timestamp: 2, content: '', merge_key: 'tool:r1:1',
        presentation: null, run_id: 'r1', role: 'assistant', message_type: 'tool_calls',
        payload: { tool_call_id: '1', tool_name: 'core_cli', phase: 'complete', args: {}, started_at: 1, completed_at: 2,
          ...('error' in outcome
            ? { status: 'error', error: outcome.error, error_code: outcome.error_code }
            : { status: 'success', data: { exit_code: 0, argv: [], stdout: outcome.stdout, stderr: outcome.stderr ?? '' } }) },
      }] };
  };
  return { calls, client: createClient(execute) };
}

async function run(args: readonly string[], client: ConversationControlClient) {
  let stdout = '';
  let stderr = '';
  const connection: ConversationControlConnectionPort = { connect: vi.fn(async () => client) };
  // 夹具里的 Host 最多允许等 10 秒。
  const exitCode = await runCli([...args, '--timeout', '5000'], {
    connection, now: () => 10, sleep: async () => undefined,
    io: { write: text => { stdout += text; }, writeError: text => { stderr += text; } },
  });
  return { exitCode, stdout, stderr, connection };
}

describe('linnya schedules、history 等命令在终端直接运行', () => {
  it('stdout 只有命令自己的输出，--pretty 才重新缩进', async () => {
    const { calls, client } = host({ stdout: '{"tasks":[]}\n' });
    expect(await run(['schedules', 'list', '--project', 'p1'], client)).toMatchObject({ exitCode: 0, stdout: '{"tasks":[]}\n', stderr: '' });
    expect(calls).toMatchObject([{ action: 'call', tool_name: 'core_cli', project_id: 'p1', args: { argv: ['schedules', 'list'] } }]);
    expect((await run(['schedules', 'list', '--project', 'p1', '--pretty'], client)).stdout).toBe('{\n  "tasks": []\n}\n');
    // 不是 JSON 的输出照原样给。
    const text = host({ stdout: '-旧\n+新\n', stderr: 'note\n' });
    expect(await run(['diff', 'workspace:/a.md', '--conversation', 'c1', '--pretty'], text.client))
      .toMatchObject({ exitCode: 0, stdout: '-旧\n+新\n', stderr: 'note\n' });
  });

  it('命令写进会话目录的文件，另外给出本机路径', async () => {
    const directory = await mkdtemp(path.join(tmpdir(), 'linnya-shared-command-'));
    directories.push(directory);
    await mkdir(path.join(directory, 'diffs'));
    await writeFile(path.join(directory, 'diffs', 'a.diff'), 'x');
    const { client } = host({ stdout: '{"filePath":"conversation:/diffs/a.diff"}\n' }, directory);
    const result = await run(['diff', 'workspace:/a.md', '--out', '--project', 'p1'], client);
    expect(result).toMatchObject({ exitCode: 0, stdout: '{"filePath":"conversation:/diffs/a.diff"}\n' });
    expect(result.stderr).toBe(`conversation:/diffs/a.diff: ${path.join(directory, 'diffs', 'a.diff')}\n`);
  });

  it('命令没做成时，按统一的退出码和错误 JSON 说明原因', async () => {
    const cases: ReadonlyArray<readonly [number | undefined, number, string]> = [
      [2, 2, 'invalid_request'],
      [1, 6, 'command_failed'],
      [77, 9, 'approval_requires_user'],
      [undefined, 8, 'internal_error'],
    ];
    for (const [commandExit, exitCode, code] of cases) {
      const { client } = host({ error: 'why', ...(commandExit !== undefined && { error_code: formatCoreCliErrorCode(commandExit) }) });
      const result = await run(['schedules', 'resume', 't1', '--project', 'p1'], client);
      expect(result, String(commandExit)).toMatchObject({ exitCode, stdout: '' });
      expect(JSON.parse(result.stderr)).toMatchObject({ ok: false, error: { code, message: 'why' } });
    }
    // history 等命令自己的错误也是一行 JSON，不再套一层。
    const nested = host({ error: '{"ok":false,"error":{"code":"version_conflict","message":"Resolve pending edits first."}}', error_code: formatCoreCliErrorCode(1) });
    const { stderr } = await run(['restore', 'workspace:/a.md', '--to', '1', '--yes', '--project', 'p1'], nested.client);
    expect(JSON.parse(stderr).error.message).toBe('version_conflict: Resolve pending edits first.');
  });

  it('帮助不需要打开 Linnya，写明终端的选项和外部调用方的规则', async () => {
    const { client } = host({ stdout: '' });
    for (const args of [['schedules', '--help'], ['schedules', 'create', '--help'], ['history', '-h']]) {
      const result = await run(args, client);
      expect(result).toMatchObject({ exitCode: 0, stderr: '' });
      expect(result.connection.connect).not.toHaveBeenCalled();
      expect(result.stdout).toContain('--project <id> | --conversation <id>');
    }
    expect((await run(['schedules', '--help'], client)).stdout).toContain('The user turns tasks on, not you');
    expect((await run(['history', '--help'], client)).stdout).not.toContain('scheduled');
  });
});

import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  formatLinnyaCommandErrorCode,
  type ConversationControlCommandsRequest,
  type ConversationControlCommandsResponse,
} from '@app/schemas';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import type { ConversationControlClient } from '../definitions/cli';
import { createClient } from './conversationClient.fixture';
import { runCli } from './runCli';

type Outcome =
  | { readonly stdout: string; readonly stderr?: string }
  | { readonly error: string; readonly error_code?: string };
type Answer = Exclude<ConversationControlCommandsResponse, { status: 'accepted' }>;

const base = { schema_version: 1, ok: true } as const;
const finished = (exit_code: number, stdout: string, stderr = ''): Answer =>
  ({ ...base, command: 'commands', status: 'finished', exit_code, stdout, stderr });

/** Host 先按 `answers` 逐次回答，用完后接纳运行：一次状态、一条工具消息，结果由用例给出。 */
function host(outcome: Outcome, options: { directory?: string; answers?: readonly Answer[]; reused?: boolean } = {}) {
  const calls: ConversationControlCommandsRequest[] = [];
  const receipt = {
    conversation_id: 'c1', user_message_id: 'm1', turn_id: 't1', run_id: 'r1', execution_id: 'e1', agent_id: 'default', accepted_at: 1,
  };
  const execute: ConversationControlClient['execute'] = async request => {
    if (request.command === 'commands') {
      calls.push(request);
      return options.answers?.[calls.length - 1] ?? { ...base, command: 'commands', status: 'accepted', conversation_reused: options.reused ?? true, receipt,
        conversation_directory: options.directory ?? '/nowhere' };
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
        payload: { tool_call_id: '1', tool_name: 'linnya_command', phase: 'complete', args: {}, started_at: 1, completed_at: 2,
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
  const connect = vi.fn(async () => client);
  // 夹具里的 Host 最多允许等 10 秒。
  const exitCode = await runCli([...args, '--timeout', '5000'], {
    connection: { connect }, now: () => 10, sleep: async () => undefined, env: {},
    io: { write: text => { stdout += text; }, writeError: text => { stderr += text; } },
  });
  return { exitCode, stdout, stderr, connect };
}

async function temporaryDirectory(): Promise<string> {
  const directory = await mkdtemp(path.join(tmpdir(), 'linnya-host-command-'));
  onTestFinished(() => rm(directory, { recursive: true, force: true }));
  return directory;
}

describe('在终端运行 linnya history、linnya base 等命令', () => {
  it('stdout 只有命令自己的输出，--pretty 才重新缩进', async () => {
    const { calls, client } = host({ stdout: '{"rows":[]}\n' });
    expect(await run(['base', 'read', 'rows', 'workspace:/选题.base', '--project', 'p1'], client))
      .toMatchObject({ exitCode: 0, stdout: '{"rows":[]}\n', stderr: '' });
    expect(calls).toEqual([{ schema_version: 1, command: 'commands', project_id: 'p1', argv: ['base', 'read', 'rows', 'workspace:/选题.base'] }]);
    expect((await run(['schedules', 'list', '--project', 'p1', '--pretty'], client)).stdout).toBe('{\n  "rows": []\n}\n');
    // 不是 JSON 的输出照原样给。
    const text = host({ stdout: '-旧\n+新\n', stderr: 'note\n' });
    expect(await run(['diff', 'workspace:/a.md', '--conversation', 'c1', '--pretty'], text.client))
      .toMatchObject({ exitCode: 0, stdout: '-旧\n+新\n', stderr: 'note\n' });
  });

  it('命令要读的本机文件由 Host 说出，终端读出内容再送去；读不到时不运行', async () => {
    const directory = await temporaryDirectory();
    const file = path.join(directory, 'rows.json');
    await writeFile(file, '[{"标题":"甲"}]');
    const args = ['base', 'write', 'rows', 'workspace:/选题.base', '--file', file, '--project', 'p1'];
    const answers = (required: string): Answer[] => [{ ...base, command: 'commands', status: 'input_files_required', paths: [required] }];

    const { calls, client } = host({ stdout: '{"ok":true}\n' }, { answers: answers(file) });
    expect(await run(args, client)).toMatchObject({ exitCode: 0, stdout: '{"ok":true}\n' });
    expect(calls).toHaveLength(2);
    expect(calls[1]).toEqual({ ...calls[0], input_files: [{ path: file, text: '[{"标题":"甲"}]' }] });

    // 不存在、不是 UTF-8 的文件说明是哪一份、为什么，不送读坏的文字。
    const gbk = path.join(directory, 'gbk.csv');
    await writeFile(gbk, Buffer.from([0xb1, 0xea, 0xcc, 0xe2]));
    for (const [required, reason] of [[path.join(directory, 'missing.json'), 'ENOENT'], [gbk, 'utf-8']] as const) {
      const refused = host({ stdout: '' }, { answers: answers(required) });
      const result = await run(args, refused.client);
      expect(result).toMatchObject({ exitCode: 2, stdout: '' });
      expect(JSON.parse(result.stderr).error.message).toContain(`could not read ${required}: `);
      expect(JSON.parse(result.stderr).error.message).toContain(reason);
      expect(refused.calls).toHaveLength(1);
    }
  });

  it('命令写进会话目录的文件，另外给出本机路径；只算输出里真实存在的完整地址', async () => {
    const directory = await temporaryDirectory();
    await mkdir(path.join(directory, 'slides-exports'));
    // 导出文件名来自演示稿标题，可以带空格。
    await writeFile(path.join(directory, 'slides-exports', '季度 复盘-v3.pptx'), 'pptx');
    const stdout = `${JSON.stringify({
      file: { locator: 'conversation:/slides-exports/季度 复盘-v3.pptx' },
      previews: ['conversation:/slides-exports/没有写出.jpg'],
      hint: 'Read files under conversation:/slides-exports or conversation:/../escape.jpg',
      escape: 'conversation:/../escape.jpg',
    })}\n`;
    const { client } = host({ stdout }, { directory });
    const result = await run(['slides', 'export', '--presentation', 'deck-1', '--project', 'p1'], client);
    expect(result).toMatchObject({ exitCode: 0, stdout });
    expect(result.stderr).toBe(
      `conversation:/slides-exports/季度 复盘-v3.pptx: ${path.join(directory, 'slides-exports', '季度 复盘-v3.pptx')}\n`,
    );
  });

  it('新开了对话时在 stderr 说一次它的 ID，续用和指定对话时不说', async () => {
    const args = ['base', 'task', 'next', 'T', '--project', 'p1'];
    expect(await run(args, host({ stdout: '{"ok":true}\n' }, { reused: false }).client)).toMatchObject({
      exitCode: 0, stdout: '{"ok":true}\n', stderr: 'Started conversation c1. After a break, continue it with --conversation c1.\n',
    });
    expect((await run(args, host({ stdout: '' }).client)).stderr).toBe('');
    // 指定了对话时 Host 回答的也是 false。
    const given = host({ stdout: '' }, { reused: false });
    expect((await run(['base', 'task', 'next', 'T', '--conversation', 'c1'], given.client)).stderr).toBe('');
  });

  it('命令没做成时照原样给出它自己的说明，退出码统一成终端的那几个', async () => {
    const own = '{"ok":false,"code":"version_conflict","message":"提交版本 0，当前版本 1"}';
    for (const [commandExit, exitCode] of [[2, 2], [1, 6], [8, 6], [69, 7], [70, 8], [77, 9], [130, 6]] as const) {
      const { client } = host({ error: own, error_code: formatLinnyaCommandErrorCode(commandExit) });
      expect(await run(['base', 'write', 'add', 'workspace:/选题.base', '--project', 'p1'], client), String(commandExit))
        .toMatchObject({ exitCode, stdout: '', stderr: `${own}\n` });
    }
    // 命令没跑出结果时，是终端自己的错误。
    const broken = await run(['schedules', 'list', '--project', 'p1'], host({ error: 'why' }).client);
    expect(broken).toMatchObject({ exitCode: 8, stdout: '' });
    expect(JSON.parse(broken.stderr)).toMatchObject({ ok: false, command: 'commands', error: { code: 'internal_error', message: 'why' } });
  });

  it('写错的参数当场得到原因，不等运行', async () => {
    const { calls, client } = host({ stdout: '' }, { answers: [finished(2, '', 'Unknown command "bsae".\n')] });
    const result = await run(['bsae', 'read'], client);
    expect(result).toMatchObject({ exitCode: 2, stdout: '', stderr: 'Unknown command "bsae".\n' });
    expect(calls).toHaveLength(1);
  });

  it('共用命令的帮助不用打开 Linnya，插件的帮助由它给出；都写明终端多出来的选项', async () => {
    const { client } = host({ stdout: '' });
    for (const args of [['schedules', '--help'], ['schedules', 'create', '--help'], ['history', '-h']]) {
      const result = await run(args, client);
      expect(result).toMatchObject({ exitCode: 0, stderr: '' });
      expect(result.connect).not.toHaveBeenCalled();
      expect(result.stdout).toContain('From a terminal, also give --project <id>');
    }
    expect((await run(['schedules', '--help'], client)).stdout).toContain('The user turns tasks on, not you');
    expect((await run(['history', '--help'], client)).stdout).not.toContain('scheduled');

    const plugin = host({ stdout: '' }, { answers: [finished(0, 'Usage: linnya base ...\n')] });
    expect(await run(['base', '--help'], plugin.client)).toMatchObject({
      exitCode: 0, stderr: '', stdout: expect.stringMatching(/^Usage: linnya base \.\.\.\n\nFrom a terminal, also give --project <id>.*\n$/u),
    });
  });
});

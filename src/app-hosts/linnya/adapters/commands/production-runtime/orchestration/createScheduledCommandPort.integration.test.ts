import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { startPluginCliShellBridgeRuntime } from '../../../../application/plugin-cli-shell-bridge';
import type { ScheduledCommandPort } from '../../../../application/scheduled-tasks';
import { createScheduledCommandPort } from './createScheduledCommandPort';

const roots: string[] = [];
afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});

async function prepare(openDataEntry?: Parameters<typeof createScheduledCommandPort>[0]['openDataEntry']) {
  const root = await realpath(await mkdtemp(path.join(os.tmpdir(), 'scheduled-')));
  roots.push(root);
  const cwd = path.join(root, '商品 库存');
  await mkdir(cwd);
  let folder: string | undefined = cwd;
  const port = createScheduledCommandPort({
    openDataEntry,
    folders: {
      read: async () =>
        folder ? { path: folder, displayPath: folder, available: true } : undefined,
    },
    managedRoot: path.join(root, 'managed'),
    runtime: {
      platformRuntime: { schema_version: 1, platform: 'darwin' },
      shell: { platform: 'macos', shell_semantics_id: 'zsh' },
      environment: { revision: '1', entries: { PATH: '/usr/bin:/bin' } },
    },
  });
  const controller = new AbortController();
  const entry = '同步.mjs';
  const requestApproval = vi.fn(async () => false);
  const input: Parameters<ScheduledCommandPort['execute']>[0] = {
    taskId: 'task',
    projectId: 'project',
    runId: 'run',
    permission: 'standard',
    signal: controller.signal,
    requestApproval,
    command: { program: 'node', entry, cwd, args: ['华 东', '$(echo hello)'], timeout_seconds: 5 },
  };
  return {
    root,
    cwd,
    port,
    input,
    controller,
    requestApproval,
    script: (content: string) => writeFile(path.join(cwd, entry), content),
    select: (next?: string) => {
      folder = next;
    },
  };
}

describe.runIf(process.platform === 'darwin')('one local command in a project folder', () => {
  it('uses the host Node and passes each argument literally, with the standard filesystem boundary', async () => {
    const f = await prepare();
    await f.script(
      "import fs from 'node:fs'; fs.writeFileSync('同步.json', JSON.stringify(process.argv.slice(2)))"
    );
    expect(await f.port.bindDirectory('project', '.')).toBe(f.cwd);
    expect(await f.port.execute(f.input)).toEqual({ kind: 'exited', exit_code: 0 });
    expect(JSON.parse(await readFile(path.join(f.cwd, '同步.json'), 'utf8'))).toEqual(
      f.input.command.args
    );
    expect(f.requestApproval).not.toHaveBeenCalled();
    await f.script("import fs from 'node:fs'; fs.writeFileSync('../outside', 'no')");
    expect(await f.port.execute(f.input)).toMatchObject({ kind: 'exited', exit_code: 1 });
    await expect(readFile(path.join(f.root, 'outside'))).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('binds a real process to a short-lived submission endpoint without exposing a shell execution', async () => {
    const bridge = await startPluginCliShellBridgeRuntime({
      resolveCli: () => undefined, internalDataContext: {},
      diagnostics: { recordUnexpectedFailure: vi.fn() },
    });
    const calls: unknown[] = [];
    let url = '';
    let token = '';
    try {
      const f = await prepare(({ projectId, runId }) => {
        const scope = bridge.openDataEntry(body => {
          calls.push({ projectId, runId, body });
          return { status: 'unconfirmed' };
        });
        url = scope.environment.LINNYA_DATA_ENTRY_URL;
        token = scope.environment.LINNYA_DATA_ENTRY_TOKEN;
        return scope;
      });
      await f.script([
        'const { LINNYA_DATA_ENTRY_URL, LINNYA_DATA_ENTRY_TOKEN } = process.env;',
        'const res = await fetch(LINNYA_DATA_ENTRY_URL, { method: "POST",',
        'headers: { authorization: "Bearer " + LINNYA_DATA_ENTRY_TOKEN }, body: JSON.stringify({batchId: "b1"}) });',
        'if ((await res.json()).status !== "unconfirmed") process.exitCode = 2;',
      ].join('\n'));
      expect(await f.port.execute(f.input)).toEqual({ kind: 'exited', exit_code: 0 });
      expect(calls).toEqual([{ projectId: 'project', runId: 'run', body: { batchId: 'b1' } }]);
      const retry = await fetch(url, { method: 'POST', headers: { authorization: 'Bearer ' + token }, body: '{}' });
      expect(retry.status).toBe(401);
    } finally {
      await bridge.closeAndWait();
    }
  });

  it('distinguishes removed files, missing executables and changed folders, including the managed location', async () => {
    const f = await prepare();
    expect(await f.port.execute(f.input)).toEqual({ kind: 'entry_unavailable' });
    expect(
      await f.port.execute({
        ...f.input,
        command: { ...f.input.command, program: '/missing-program' },
      })
    ).toEqual({ kind: 'program_unavailable' });
    f.select();
    expect(await f.port.execute(f.input)).toEqual({ kind: 'directory_unavailable' });
    const managed = await f.port.bindDirectory('project', '.');
    expect(managed).toBeTruthy();
    expect(await f.port.bindDirectory('project', '..')).toBeUndefined();
    expect(await f.port.bindDirectory('second', '.')).not.toBe(managed);
    if (!managed) throw new Error('Missing managed directory');
    await rm(managed, { recursive: true });
    expect(
      await f.port.execute({ ...f.input, command: { ...f.input.command, cwd: managed } })
    ).toEqual({ kind: 'directory_unavailable' });
  });

  it('keeps only the error tail and stops runaway output without blocking the next invocation', async () => {
    const f = await prepare();
    await f.script("process.stdout.write('x'.repeat(1024 * 1024)); process.stderr.write('!')");
    expect(await f.port.execute(f.input)).toEqual({ kind: 'output_limit_exceeded' });

    await f.script("process.stderr.write('x'.repeat(2300) + '缺少依赖'); process.exitCode = 7");
    const failure = await f.port.execute(f.input);
    expect(failure).toEqual({
      kind: 'exited',
      exit_code: 7,
      stderr: 'x'.repeat(2044) + '缺少依赖',
    });

    await f.script("process.stderr.write('warning'); process.stdout.write('written')");
    expect(await f.port.execute(f.input)).toEqual({ kind: 'exited', exit_code: 0 });

    // 一个汉字被拆在两次输出里，摘要里仍要是完整的字。
    await f.script([
      "import fs from 'node:fs'; const text = Buffer.from('缺少依赖'); process.exitCode = 3;",
      'fs.writeSync(2, text.subarray(0, 4)); setTimeout(() => fs.writeSync(2, text.subarray(4)), 100);',
    ].join('\n'));
    expect(await f.port.execute(f.input)).toEqual({ kind: 'exited', exit_code: 3, stderr: '缺少依赖' });
  });

  it('reports a process that died without being stopped here as its own failure, with the signal and error tail', async () => {
    const f = await prepare();
    await f.script("import fs from 'node:fs'; fs.writeSync(2, '内存不足'); process.kill(process.pid, 'SIGKILL')");
    expect(await f.port.execute(f.input)).toEqual({
      kind: 'killed_by_signal', signal: 'SIGKILL', stderr: '内存不足',
    });
  });

  it('reports a command the policy refuses as denied without asking the user', async () => {
    const f = await prepare();
    // 嵌套的 shell 超过风险识别能展开的层数，无法判断时不启动，也没有可以批准的内容。
    const nested = Array.from({ length: 5 }).reduce<string>(
      inner => "'zsh -c " + inner.split("'").join("'\\''") + "'", "'true'");
    expect(await f.port.execute({
      ...f.input,
      command: { program: '/bin/zsh', cwd: f.cwd, args: ['-c', nested], timeout_seconds: 5 },
    })).toEqual({ kind: 'permission_denied' });
    expect(f.requestApproval).not.toHaveBeenCalled();
  });

  it('does not launch without permission and stops an actual process on timeout or cancellation', async () => {
    const f = await prepare();
    f.input.command.args = [];
    await f.script(
      "import fs from 'node:fs'; fs.writeFileSync('started', 'yes'); setInterval(()=>{}, 200)"
    );
    // 没有批准就不启动，结果写明是用户拒绝；问的时候说清批准后用哪一档。
    expect(await f.port.execute({ ...f.input, permission: 'read_only' })).toEqual({
      kind: 'approval_rejected',
    });
    expect(f.requestApproval.mock.calls).toEqual([['standard']]);
    const marker = path.join(f.cwd, 'started');
    await expect(readFile(marker)).rejects.toMatchObject({ code: 'ENOENT' });
    const running = f.port.execute(f.input);
    await vi.waitFor(async () => expect(await readFile(marker, 'utf8')).toBe('yes'), {
      timeout: 3000,
    });
    f.controller.abort();
    expect(await running).toEqual({ kind: 'interrupted' });
    expect(
      await f.port.execute({
        ...f.input,
        command: { ...f.input.command, timeout_seconds: 1 },
        signal: new AbortController().signal,
      })
    ).toEqual({ kind: 'timed_out' });
  });
});

import { chmod, mkdir, mkdtemp, readdir, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { startPluginCliShellBridgeRuntime } from '../../../../application/plugin-cli-shell-bridge';
import type { ScheduledCommandPort } from '../../../../application/scheduled-tasks';
import { createProjectScriptFolders } from './createProjectScriptFolders';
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
  let available = true;
  const port = createScheduledCommandPort({
    openDataEntry,
    folders: createProjectScriptFolders({
      read: async () =>
        folder ? { path: folder, displayPath: folder, available } : undefined,
    }, path.join(root, 'managed')),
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
    select: (next?: string, canOpen = true) => {
      folder = next;
      available = canOpen;
    },
  };
}

describe.runIf(process.platform === 'darwin')('one local command in a project folder', () => {
  it('uses the host Node and passes each argument literally, with the standard filesystem boundary', async () => {
    const f = await prepare();
    await f.script(
      "import fs from 'node:fs'; fs.writeFileSync('同步.json', JSON.stringify(process.argv.slice(2)))"
    );
    expect(await f.port.bind('project', { ...f.input.command, cwd: '.' })).toEqual({ ok: true, command: f.input.command });
    expect(await f.port.execute(f.input)).toEqual({ kind: 'exited', exit_code: 0 });
    expect(JSON.parse(await readFile(path.join(f.cwd, '同步.json'), 'utf8'))).toEqual(
      f.input.command.args
    );
    expect(f.requestApproval).not.toHaveBeenCalled();
    await f.script("import fs from 'node:fs'; fs.writeFileSync('../outside', 'no')");
    expect(await f.port.execute(f.input)).toMatchObject({ kind: 'exited', exit_code: 1 });
    await expect(readFile(path.join(f.root, 'outside'))).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('keeps temporary files out of the folder the user chose', async () => {
    const f = await prepare();
    f.input.command.args = [];
    await f.script(
      "import fs from 'node:fs'; import os from 'node:os'; fs.writeFileSync(os.tmpdir() + '/part.json', '[]')"
    );
    expect(await f.port.execute(f.input)).toEqual({ kind: 'exited', exit_code: 0 });
    expect(await readdir(f.cwd)).toEqual([f.input.command.entry]);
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
    const managed = await f.port.scriptFolder('project');
    if (managed?.source !== 'linnya') throw new Error('Missing managed directory');
    expect((await f.port.scriptFolder('second'))?.path).not.toBe(managed.path);
    await rm(managed.path, { recursive: true });
    expect(
      await f.port.execute({ ...f.input, command: { ...f.input.command, cwd: managed.path } })
    ).toEqual({ kind: 'directory_unavailable' });
    // 登记的文件夹打不开时要让用户看见，不能悄悄换成保留目录。
    f.select(f.cwd, false);
    expect(await f.port.scriptFolder('project')).toBeUndefined();
    expect(await f.port.bind('project', f.input.command)).toMatchObject({ ok: false, code: 'directory_unavailable' });
  });

  it('refuses to save what could not start, and names what to correct', async () => {
    const f = await prepare();
    await f.script('process.exit(0)');
    await writeFile(path.join(f.root, 'outside.mjs'), 'process.exit(0)');
    await symlink(path.join(f.root, 'outside.mjs'), path.join(f.cwd, 'link.mjs'));
    await mkdir(path.join(f.cwd, '子目录'));
    const { command } = f.input;
    const refused: ReadonlyArray<readonly [Partial<typeof command>, string, string | undefined, RegExp]> = [
      [{ entry: '没有.mjs' }, 'entry_unavailable', path.join(f.cwd, '没有.mjs'), /readable file/u],
      [{ entry: '子目录' }, 'entry_unavailable', path.join(f.cwd, '子目录'), /readable file/u],
      // 能写脚本文件夹的人不能借链接或上级目录，让任务运行别处的文件。
      [{ entry: '../outside.mjs' }, 'entry_unavailable', path.join(f.root, 'outside.mjs'), /inside/u],
      [{ entry: 'link.mjs' }, 'entry_unavailable', path.join(f.cwd, 'link.mjs'), /inside/u],
      [{ cwd: '..' }, 'directory_unavailable', f.root, /existing folder inside/u],
      [{ cwd: '没有' }, 'directory_unavailable', path.join(f.cwd, '没有'), /existing folder inside/u],
      [{ program: 'python3' }, 'program_unavailable', undefined, /absolute path/u],
      [{ program: path.join(f.cwd, '同步.mjs') }, 'program_unavailable', undefined, /executable/u],
    ];
    for (const [change, code, lookedFor, message] of refused) {
      expect(await f.port.bind('project', { ...command, ...change }), JSON.stringify(change))
        .toEqual({ ok: false, code, path: lookedFor, message: expect.stringMatching(message) });
    }
    // 保存时通过的写法，运行时也认。
    const bound = await f.port.bind('project', { ...command, cwd: '子目录', entry: '../同步.mjs' });
    expect(bound).toMatchObject({ ok: true, command: { cwd: path.join(f.cwd, '子目录') } });
    if (bound.ok) expect(await f.port.execute({ ...f.input, command: bound.command })).toEqual({ kind: 'exited', exit_code: 0 });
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

  it('enforces strict folder-watch eligibility using the same location and risk checks', async () => {
    const f = await prepare();
    const inbox = path.join(f.cwd, 'inbox');
    const nested = path.join(inbox, 'sub');
    const scripts = path.join(f.cwd, 'scripts');
    await Promise.all([mkdir(inbox), mkdir(scripts)]);
    await mkdir(nested);
    const externalEntry = path.join(scripts, 'sync.mjs');
    const insideEntry = path.join(inbox, 'inside.mjs');
    const outsideEntry = path.join(f.root, 'outside.mjs');
    await Promise.all([
      writeFile(externalEntry, 'process.exit(0)'),
      writeFile(insideEntry, 'process.exit(0)'),
      writeFile(outsideEntry, 'process.exit(0)'),
    ]);
    const validCommand = {
      program: 'node',
      entry: '../scripts/sync.mjs',
      cwd: inbox,
      args: ['--region', '华 东'],
      timeout_seconds: 60,
    };

    expect(
      await f.port.checkWatchEligibility?.({ projectId: 'project', command: validCommand, permission: 'standard' }),
    ).toEqual({ eligible: true, directory: inbox });

    // 非标准权限、缺入口、项目无登记本地文件夹、根目录 cwd、多级子目录 cwd、入口在 cwd 内均拒绝。
    expect(
      await f.port.checkWatchEligibility?.({ projectId: 'project', command: validCommand, permission: 'read_only' }),
    ).toMatchObject({ eligible: false, reason: expect.stringMatching(/standard/u) });
    expect(
      await f.port.checkWatchEligibility?.({ projectId: 'project', command: validCommand, permission: 'full_access' }),
    ).toMatchObject({ eligible: false, reason: expect.stringMatching(/standard/u) });
    expect(
      await f.port.checkWatchEligibility?.({
        projectId: 'project',
        command: { ...validCommand, entry: undefined },
        permission: 'standard',
      }),
    ).toMatchObject({ eligible: false, reason: expect.stringMatching(/entry/u) });
    expect(
      await f.port.checkWatchEligibility?.({
        projectId: 'project',
        command: { ...validCommand, cwd: f.cwd, entry: 'scripts/sync.mjs' },
        permission: 'standard',
      }),
    ).toMatchObject({ eligible: false, reason: expect.stringMatching(/direct real subdirectory/u) });
    expect(
      await f.port.checkWatchEligibility?.({
        projectId: 'project',
        command: { ...validCommand, cwd: nested, entry: '../../scripts/sync.mjs' },
        permission: 'standard',
      }),
    ).toMatchObject({ eligible: false, reason: expect.stringMatching(/direct real subdirectory/u) });
    expect(
      await f.port.checkWatchEligibility?.({
        projectId: 'project',
        command: { ...validCommand, entry: 'inside.mjs' },
        permission: 'standard',
      }),
    ).toMatchObject({ eligible: false, reason: expect.stringMatching(/outside the watched/u) });
    expect(
      await f.port.checkWatchEligibility?.({
        projectId: 'project',
        command: { ...validCommand, entry: '../../outside.mjs' },
        permission: 'standard',
      }),
    ).toMatchObject({ eligible: false, reason: expect.stringMatching(/entry/u) });

    // 软链替换目录、软链入口或软链父目录均拒绝。
    const symlinkInbox = path.join(f.cwd, 'inbox-link');
    await symlink(inbox, symlinkInbox);
    expect(
      await f.port.checkWatchEligibility?.({
        projectId: 'project',
        command: { ...validCommand, cwd: symlinkInbox },
        permission: 'standard',
      }),
    ).toMatchObject({ eligible: false });

    const symlinkEntry = path.join(scripts, 'link.mjs');
    await symlink(externalEntry, symlinkEntry);
    expect(
      await f.port.checkWatchEligibility?.({
        projectId: 'project',
        command: { ...validCommand, entry: '../scripts/link.mjs' },
        permission: 'standard',
      }),
    ).toMatchObject({ eligible: false });

    const symlinkScriptsDir = path.join(f.cwd, 'scripts-link');
    await symlink(scripts, symlinkScriptsDir);
    expect(
      await f.port.checkWatchEligibility?.({
        projectId: 'project',
        command: { ...validCommand, entry: '../scripts-link/sync.mjs' },
        permission: 'standard',
      }),
    ).toMatchObject({ eligible: false });

    // 程序位于 cwd 内或项目文件夹内软链程序均拒绝。
    const binInsideCwd = path.join(inbox, 'run.sh');
    await writeFile(binInsideCwd, '#!/bin/sh\nexit 0\n');
    await chmod(binInsideCwd, 0o755);
    expect(
      await f.port.checkWatchEligibility?.({
        projectId: 'project',
        command: { ...validCommand, program: binInsideCwd },
        permission: 'standard',
      }),
    ).toMatchObject({ eligible: false, reason: expect.stringMatching(/program/u) });

    // 命中固定风险规则需要逐次审批的命令拒绝监听（与 execute 共用同一份规则）。
    const nestedShell = Array.from({ length: 5 }).reduce<string>(
      inner => "'zsh -c " + inner.split("'").join("'\\''") + "'",
      "'true'",
    );
    expect(
      await f.port.checkWatchEligibility?.({
        projectId: 'project',
        command: { ...validCommand, program: '/bin/zsh', args: ['-c', nestedShell] },
        permission: 'standard',
      }),
    ).toMatchObject({ eligible: false, reason: expect.stringMatching(/approval/u) });

    // 取消项目本地文件夹登记（退回 Linnya 保留目录）后不再满足目录监听资格。
    f.select(undefined);
    expect(
      await f.port.checkWatchEligibility?.({ projectId: 'project', command: validCommand, permission: 'standard' }),
    ).toMatchObject({ eligible: false, reason: expect.stringMatching(/registered on the project/u) });
  });
});

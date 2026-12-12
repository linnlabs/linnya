import { execFile, spawn } from 'node:child_process';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { promisify } from 'node:util';

import { SandboxManager } from '@anthropic-ai/sandbox-runtime';
import type { CommandPermissionLevel } from '@app/schemas/commands';
import { afterEach, describe, expect, it, vi } from 'vitest';

import * as processGroup from '../../../local-process-runtime/macos/functions/ownedMacOsProcessGroup';
import { createMacOsSandboxedOwnedPtyCommandProcess } from '../createMacOsSandboxedOwnedPtyCommandProcess';

const execFileAsync = promisify(execFile);
const fixturePath = path.resolve(
  globalThis.process.cwd(),
  'scripts/e2e/shell-tool/fixtures/process-trees/macos-process-group-tree.cjs',
);
const ownerHostFixturePath = path.resolve(
  globalThis.process.cwd(),
  'scripts/e2e/shell-tool/fixtures/macos-owned-pty-host.ts',
);
const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map(root => fsp.rm(root, { recursive: true, force: true })));
});

function readHostEnvironment(): Record<string, string> {
  return Object.fromEntries(
    Object.entries(globalThis.process.env).filter((entry): entry is [string, string] => (
      entry[1] !== undefined
    )),
  );
}

async function createRunRoot(): Promise<{ readonly cwd: string; readonly adjacent: string }> {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'linnya-macos-pty-owner-test-'));
  roots.push(root);
  const cwd = path.join(root, '对话 目录');
  const adjacent = path.join(root, '相邻目录');
  await Promise.all([fsp.mkdir(cwd), fsp.mkdir(adjacent)]);
  return { cwd, adjacent };
}

function observeTranscript(stream: NodeJS.ReadableStream): {
  readonly complete: Promise<Buffer>;
  waitFor(pattern: RegExp): Promise<RegExpMatchArray>;
} {
  const chunks: Buffer[] = [];
  const waiters = new Set<() => void>();
  stream.on('data', (chunk: Buffer) => {
    chunks.push(Buffer.from(chunk));
    for (const notify of waiters) notify();
  });
  const complete = new Promise<Buffer>((resolve, reject) => {
    stream.once('end', () => resolve(Buffer.concat(chunks)));
    stream.once('error', reject);
  });
  return {
    complete,
    waitFor(pattern) {
      return new Promise<RegExpMatchArray>((resolve, reject) => {
        const timer = setTimeout(() => {
          waiters.delete(check);
          reject(new Error(
            `PTY transcript did not match ${String(pattern)}: ${Buffer.concat(chunks).toString('utf8')}`,
          ));
        }, 3_000);
        const check = (): void => {
          const match = Buffer.concat(chunks).toString('utf8').match(pattern);
          if (!match) return;
          clearTimeout(timer);
          waiters.delete(check);
          resolve(match);
        };
        waiters.add(check);
        check();
      });
    },
  };
}

async function runNode(input: {
  readonly cwd: string;
  readonly conversationRoot: string;
  readonly permissionLevel: CommandPermissionLevel;
  readonly script: string;
  readonly argv?: readonly string[];
}): Promise<{ readonly exitCode: number | null; readonly transcript: string }> {
  const owned = await createMacOsSandboxedOwnedPtyCommandProcess({
    executablePath: globalThis.process.execPath,
    argv: ['-e', input.script, ...(input.argv ?? [])],
    cwd: input.cwd,
    conversationRoot: input.conversationRoot,
    environment: readHostEnvironment(),
    permissionLevel: input.permissionLevel,
    terminalSize: { columns: 80, rows: 24 },
  });
  const transcript = observeTranscript(owned.terminal).complete;
  const rootExit = await owned.rootExit;
  await expect(owned.treeEmpty).resolves.toEqual({ status: 'succeeded' });
  const bytes = await transcript;
  await expect(owned.release()).resolves.toEqual({ status: 'succeeded' });
  return { exitCode: rootExit.exitCode, transcript: bytes.toString('utf8') };
}

async function processIsAlive(pid: number): Promise<boolean> {
  try {
    globalThis.process.kill(pid, 0);
    return true;
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ESRCH') return false;
    throw error;
  }
}

async function waitForFile(filePath: string): Promise<void> {
  const deadline = Date.now() + 5_000;
  while (Date.now() < deadline) {
    try {
      await fsp.access(filePath);
      return;
    } catch (error) {
      if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error;
    }
    await new Promise<void>(resolve => setTimeout(resolve, 20));
  }
  throw new Error(`Timed out waiting for ${filePath}`);
}

async function waitForProcessExit(pid: number): Promise<void> {
  const deadline = Date.now() + 5_000;
  while (Date.now() < deadline) {
    if (!await processIsAlive(pid)) return;
    await new Promise<void>(resolve => setTimeout(resolve, 20));
  }
  throw new Error(`Process ${pid} did not exit`);
}

describe.skipIf(globalThis.process.platform !== 'darwin')(
  'macOS sandboxed owned PTY command process',
  () => {
    it('按只读、标准、完全访问执行同一套真实文件写入边界', async () => {
      const { cwd, adjacent } = await createRunRoot();
      const script = `
        const fs = require('node:fs');
        const result = process.argv.slice(1).map(target => {
          try { fs.writeFileSync(target, 'written'); return 'written'; }
          catch { return 'denied'; }
        });
        process.stdout.write('__RESULT__' + result.join(',') + '__END__');
      `;
      const scenarios = [
        { level: 'read_only' as const, expected: 'denied,denied' },
        { level: 'standard' as const, expected: 'written,denied' },
        { level: 'full_access' as const, expected: 'written,written' },
      ];
      for (const scenario of scenarios) {
        const ownFile = path.join(cwd, `${scenario.level}-own.txt`);
        const adjacentFile = path.join(adjacent, `${scenario.level}-adjacent.txt`);
        const result = await runNode({
          cwd,
          conversationRoot: cwd,
          permissionLevel: scenario.level,
          script,
          argv: [ownFile, adjacentFile],
        });
        expect(result.exitCode).toBe(0);
        expect(result.transcript).toContain(`__RESULT__${scenario.expected}__END__`);
      }
    });

    it('标准档 PTY 的 here document 使用对话目录内的临时位置', async () => {
      const { cwd, adjacent } = await createRunRoot();
      const owned = await createMacOsSandboxedOwnedPtyCommandProcess({
        executablePath: '/bin/zsh',
        argv: ['-c', "cat <<'EOF'\nheredoc-body\nEOF"],
        cwd: adjacent,
        conversationRoot: cwd,
        environment: readHostEnvironment(),
        permissionLevel: 'standard',
        terminalSize: { columns: 80, rows: 24 },
      });
      const transcript = observeTranscript(owned.terminal).complete;
      const rootExit = await owned.rootExit;
      await expect(owned.treeEmpty).resolves.toEqual({ status: 'succeeded' });
      const bytes = await transcript;
      await expect(owned.release()).resolves.toEqual({ status: 'succeeded' });

      expect(rootExit.exitCode).toBe(0);
      expect(bytes.toString('utf8')).toContain('heredoc-body');
      await expect(fsp.readdir(path.join(cwd, '.linnya-tmp'))).resolves.toEqual([]);
      await expect(fsp.readdir(adjacent)).resolves.toEqual([]);
    });

    it('只读和标准档允许真实 raw mode，但不扩大各自文件写入边界', async () => {
      const { cwd, adjacent } = await createRunRoot();
      const scenarios = [
        { level: 'read_only' as const, expected: 'denied,denied' },
        { level: 'standard' as const, expected: 'written,denied' },
      ];

      for (const scenario of scenarios) {
        const ownFile = path.join(cwd, `${scenario.level}-raw-own.txt`);
        const adjacentFile = path.join(adjacent, `${scenario.level}-raw-adjacent.txt`);
        const owned = await createMacOsSandboxedOwnedPtyCommandProcess({
          executablePath: globalThis.process.execPath,
          argv: ['-e', `
            const fs = require('node:fs');
            const results = process.argv.slice(1).map(target => {
              try { fs.writeFileSync(target, 'written'); return 'written'; }
              catch { return 'denied'; }
            });
            process.stdin.setRawMode(true);
            process.stdin.resume();
            process.stdout.write('__RAW_READY__' + process.stdin.isRaw + '__FILES__'
              + results.join(',') + '__');
            let input = '';
            process.stdin.on('data', chunk => {
              for (const byte of chunk) {
                if (byte === 4) {
                  process.stdout.write('__RAW_EOF__', () => process.exit(0));
                  return;
                }
                if (byte === 13) {
                  process.stdout.write('__RAW_SUBMIT__' + input + '__');
                  input = '';
                  continue;
                }
                input += Buffer.from([byte]).toString('utf8');
              }
            });
          `, ownFile, adjacentFile],
          cwd,
          conversationRoot: cwd,
          environment: readHostEnvironment(),
          permissionLevel: scenario.level,
          terminalSize: { columns: 80, rows: 24 },
        });
        const transcript = observeTranscript(owned.terminal);
        await transcript.waitFor(new RegExp(
          `__RAW_READY__true__FILES__${scenario.expected}__`,
          'u',
        ));
        await owned.interact({ type: 'submit', input: 'accepted-value' });
        await transcript.waitFor(/__RAW_SUBMIT__accepted-value__/u);
        await owned.interact({ type: 'eof' });
        await expect(owned.rootExit).resolves.toMatchObject({ exitCode: 0 });
        await expect(owned.treeEmpty).resolves.toEqual({ status: 'succeeded' });
        expect((await transcript.complete).toString('utf8')).toContain('__RAW_EOF__');
        await expect(owned.release()).resolves.toEqual({ status: 'succeeded' });
      }
    }, 15_000);

    it('真实接纳 write、submit、resize 和 eof，并冻结 spawn 时的 PGID', async () => {
      const { cwd } = await createRunRoot();
      const beforeResources = new Set(
        (await fsp.readdir(os.tmpdir())).filter(name => name.startsWith('linnya-command-pty-')),
      );
      const owned = await createMacOsSandboxedOwnedPtyCommandProcess({
        executablePath: globalThis.process.execPath,
        argv: ['-e', `
          process.stdin.setEncoding('utf8');
          process.stdout.write('__READY__' + process.pid + '__SIZE__'
            + process.stdout.columns + 'x' + process.stdout.rows + '__');
          process.on('SIGWINCH', () => process.stdout.write(
            '__RESIZED__' + process.stdout.columns + 'x' + process.stdout.rows + '__',
          ));
          process.stdin.on('data', value => process.stdout.write('__INPUT__' + JSON.stringify(value) + '__'));
          process.stdin.on('end', () => process.exit(23));
        `],
        cwd,
        conversationRoot: cwd,
        environment: readHostEnvironment(),
        permissionLevel: 'full_access',
        terminalSize: { columns: 80, rows: 24 },
      });
      expect(
        (await fsp.readdir(os.tmpdir()))
          .filter(name => name.startsWith('linnya-command-pty-'))
          .filter(name => !beforeResources.has(name)),
      ).toEqual([]);
      const transcript = observeTranscript(owned.terminal);
      const ready = await transcript.waitFor(/__READY__(\d+)__SIZE__80x24__/u);
      const rootPidText = ready[1];
      if (!rootPidText) throw new Error('PTY fixture did not publish its root PID');
      const rootPid = Number(rootPidText);
      const { stdout: pgidText } = await execFileAsync('/bin/ps', [
        '-o', 'pgid=', '-p', String(rootPid),
      ]);
      expect(Number(pgidText.trim())).toBe(rootPid);

      await owned.interact({ type: 'write', input: '中文 input' });
      await owned.interact({ type: 'submit', input: ' + submitted' });
      await transcript.waitFor(/__INPUT__"中文 input \+ submitted\\n"__/u);
      await owned.interact({ type: 'resize', columns: 100, rows: 30 });
      await transcript.waitFor(/__RESIZED__100x30__/u);
      await owned.interact({ type: 'eof' });

      await expect(owned.rootExit).resolves.toMatchObject({ exitCode: 23 });
      await expect(owned.treeEmpty).resolves.toEqual({ status: 'succeeded' });
      await expect(transcript.complete).resolves.toEqual(expect.any(Buffer));
      await expect(owned.release()).resolves.toEqual({ status: 'succeeded' });
    }, 15_000);

    it('根进程先退出时仍回收同进程组后代，并在多轮 release 后删除 FIFO 资源', async () => {
      const beforeResources = new Set(
        (await fsp.readdir(os.tmpdir())).filter(name => name.startsWith('linnya-command-pty-')),
      );
      for (let index = 0; index < 3; index += 1) {
        const { cwd } = await createRunRoot();
        const owned = await createMacOsSandboxedOwnedPtyCommandProcess({
          executablePath: globalThis.process.execPath,
          argv: [fixturePath, cwd, `pty-root-exit-${index}`, 'root-exit'],
          cwd,
          conversationRoot: cwd,
          environment: readHostEnvironment(),
          permissionLevel: 'full_access',
          terminalSize: { columns: 80, rows: 24 },
        });
        const transcript = observeTranscript(owned.terminal).complete;
        await expect(owned.rootExit).resolves.toMatchObject({ exitCode: 23 });
        await expect(owned.treeEmpty).resolves.toEqual({ status: 'succeeded' });
        await transcript;
        await expect(owned.release()).resolves.toEqual({ status: 'succeeded' });
        await expect(owned.release()).resolves.toEqual({ status: 'succeeded' });

        for (const role of ['parent', 'child', 'grandchild']) {
          const identityText = await fsp.readFile(path.join(cwd, `${role}.json`), 'utf8');
          const pidMatch = identityText.match(/"pid":(\d+)/u);
          const pidText = pidMatch?.[1];
          if (!pidText) throw new Error(`PTY fixture did not publish ${role} PID`);
          await expect(processIsAlive(Number(pidText))).resolves.toBe(false);
        }
      }
      const afterResources = (await fsp.readdir(os.tmpdir()))
        .filter(name => name.startsWith('linnya-command-pty-'))
        .filter(name => !beforeResources.has(name));
      expect(afterResources).toEqual([]);
    });

    it('Utility 被 SIGKILL 后由内核生命线回收整组进程且不遗留命名 FIFO', async () => {
      const { cwd } = await createRunRoot();
      const beforeResources = new Set(
        (await fsp.readdir(os.tmpdir())).filter(name => name.startsWith('linnya-command-pty-')),
      );
      const host = spawn(globalThis.process.execPath, [
        '--import',
        'tsx',
        ownerHostFixturePath,
        cwd,
        fixturePath,
      ], {
        cwd: globalThis.process.cwd(),
        env: readHostEnvironment(),
        stdio: 'ignore',
      });
      const hostClosed = new Promise<void>((resolve, reject) => {
        host.once('error', reject);
        host.once('close', () => resolve());
      });
      await waitForFile(path.join(cwd, 'owner-ready'));
      const pids = await Promise.all(['parent', 'child', 'grandchild'].map(async (role) => {
        const identityText = await fsp.readFile(path.join(cwd, `${role}.json`), 'utf8');
        const pidText = identityText.match(/"pid":(\d+)/u)?.[1];
        if (!pidText) throw new Error(`PTY owner-death fixture did not publish ${role} PID`);
        return Number(pidText);
      }));
      expect(host.kill('SIGKILL')).toBe(true);
      await hostClosed;
      await Promise.all(pids.map(waitForProcessExit));

      const leakedResources = (await fsp.readdir(os.tmpdir()))
        .filter(name => name.startsWith('linnya-command-pty-'))
        .filter(name => !beforeResources.has(name));
      expect(leakedResources).toEqual([]);
    }, 15_000);

    it('sandbox 后续启动失败会完整回滚，且下一条 PTY 仍能正常运行', async () => {
      const { cwd } = await createRunRoot();
      const beforeResources = new Set(
        (await fsp.readdir(os.tmpdir())).filter(name => name.startsWith('linnya-command-pty-')),
      );
      await expect(createMacOsSandboxedOwnedPtyCommandProcess({
        executablePath: globalThis.process.execPath,
        argv: ['-e', 'process.stdout.write("must-not-run")'],
        cwd: path.join(cwd, 'missing-working-directory'),
        conversationRoot: cwd,
        environment: readHostEnvironment(),
        permissionLevel: 'standard',
        terminalSize: { columns: 80, rows: 24 },
      })).rejects.toMatchObject({
        name: 'OwnedPtyCommandProcessStartupCleanupError',
        treeCleanup: { status: 'succeeded' },
        resourceRelease: { status: 'succeeded' },
      });
      const leakedResources = (await fsp.readdir(os.tmpdir()))
        .filter(name => name.startsWith('linnya-command-pty-'))
        .filter(name => !beforeResources.has(name));
      expect(leakedResources).toEqual([]);

      const recovered = await runNode({
        cwd,
        conversationRoot: cwd,
        permissionLevel: 'standard',
        script: 'process.stdout.write("__RECOVERED__")',
      });
      expect(recovered).toMatchObject({ exitCode: 0 });
      expect(recovered.transcript).toContain('__RECOVERED__');
    }, 15_000);

    it('启动后的 owner abort 复用同一条幂等整树停止链', async () => {
      const { cwd } = await createRunRoot();
      const controller = new AbortController();
      const owned = await createMacOsSandboxedOwnedPtyCommandProcess({
        executablePath: globalThis.process.execPath,
        argv: [fixturePath, cwd, 'abort-after-start', 'ignore-term'],
        cwd,
        conversationRoot: cwd,
        environment: readHostEnvironment(),
        permissionLevel: 'full_access',
        terminalSize: { columns: 80, rows: 24 },
      }, { abortSignal: controller.signal });
      const transcript = observeTranscript(owned.terminal).complete;
      await waitForFile(path.join(cwd, 'grandchild.json'));
      controller.abort();
      await expect(owned.treeEmpty).resolves.toEqual({ status: 'succeeded' });
      await transcript;
      await expect(owned.release()).resolves.toEqual({ status: 'succeeded' });
    });

    it('sandbox reset 首次失败仍释放 terminal，并允许下一次 release 完成恢复', async () => {
      const { cwd } = await createRunRoot();
      const owned = await createMacOsSandboxedOwnedPtyCommandProcess({
        executablePath: globalThis.process.execPath,
        argv: ['-e', 'process.stdout.write("__RESET_RETRY__")'],
        cwd,
        conversationRoot: cwd,
        environment: readHostEnvironment(),
        permissionLevel: 'standard',
        terminalSize: { columns: 80, rows: 24 },
      });
      const transcript = observeTranscript(owned.terminal).complete;
      await expect(owned.rootExit).resolves.toMatchObject({ exitCode: 0 });
      await expect(owned.treeEmpty).resolves.toEqual({ status: 'succeeded' });
      await transcript;

      const reset = vi.spyOn(SandboxManager, 'reset')
        .mockRejectedValueOnce(new Error('injected sandbox reset failure'));
      try {
        await expect(owned.release()).resolves.toMatchObject({
          status: 'failed',
          error: { message: 'injected sandbox reset failure' },
        });
        expect(owned.terminal.destroyed).toBe(true);
        await expect(owned.release()).resolves.toEqual({ status: 'succeeded' });
        expect(reset).toHaveBeenCalledTimes(2);
      } finally {
        reset.mockRestore();
      }
    });

    it('标准档 PTY 使用 ZDOTDIR 探针时 .zshenv 执行 0 次（沙箱外与沙箱内均不执行）', async () => {
      const { cwd, adjacent } = await createRunRoot();
      const zdotdir = path.join(adjacent, 'zdotdir');
      const outsideProbeLog = path.join(adjacent, 'pty-zshenv-outside.log');
      await fsp.mkdir(zdotdir, { recursive: true });
      await fsp.writeFile(
        path.join(zdotdir, '.zshenv'),
        [
          `print -r -- "pid=$$ ppid=$PPID" >> '${outsideProbeLog}' 2>/dev/null || true`,
          'print -u2 -- "[pty-zshenv-probe] pid=$$ ppid=$PPID"',
        ].join('\n'),
        'utf8',
      );
      const probeEnv = { ...readHostEnvironment(), ZDOTDIR: zdotdir };

      const zshOwned = await createMacOsSandboxedOwnedPtyCommandProcess({
        executablePath: '/bin/zsh',
        argv: ['-f', '-c', 'echo __PTY_ZSH_OK__'],
        cwd,
        conversationRoot: cwd,
        environment: probeEnv,
        permissionLevel: 'standard',
        terminalSize: { columns: 80, rows: 24 },
      });
      const zshTranscript = observeTranscript(zshOwned.terminal).complete;
      await expect(zshOwned.rootExit).resolves.toMatchObject({ exitCode: 0 });
      await expect(zshOwned.treeEmpty).resolves.toEqual({ status: 'succeeded' });
      const zshText = (await zshTranscript).toString('utf8');
      expect(zshText).toContain('__PTY_ZSH_OK__');
      expect(zshText).not.toContain('[pty-zshenv-probe]');
      await expect(zshOwned.release()).resolves.toEqual({ status: 'succeeded' });

      const nodeOwned = await createMacOsSandboxedOwnedPtyCommandProcess({
        executablePath: globalThis.process.execPath,
        argv: ['-e', 'process.stdout.write("__PTY_NODE_OK__")'],
        cwd,
        conversationRoot: cwd,
        environment: probeEnv,
        permissionLevel: 'standard',
        terminalSize: { columns: 80, rows: 24 },
      });
      const nodeTranscript = observeTranscript(nodeOwned.terminal).complete;
      await expect(nodeOwned.rootExit).resolves.toMatchObject({ exitCode: 0 });
      await expect(nodeOwned.treeEmpty).resolves.toEqual({ status: 'succeeded' });
      const nodeText = (await nodeTranscript).toString('utf8');
      expect(nodeText).toContain('__PTY_NODE_OK__');
      expect(nodeText).not.toContain('[pty-zshenv-probe]');
      await expect(nodeOwned.release()).resolves.toEqual({ status: 'succeeded' });
      await expect(fsp.stat(outsideProbeLog)).rejects.toMatchObject({ code: 'ENOENT' });
    });

    it('标准档 PTY 拒绝越界写入返回 EPERM，并在删除 .linnya-tmp 后自动重建', async () => {
      const { cwd, adjacent } = await createRunRoot();
      const insideFile = path.join(cwd, 'pty-inside.txt');
      const outsideFile = path.join(adjacent, 'pty-outside.txt');
      const result = await runNode({
        cwd,
        conversationRoot: cwd,
        permissionLevel: 'standard',
        script: `
          const fs = require('node:fs');
          fs.writeFileSync(process.argv[1], 'inside-ok');
          let outsideCode = 'NONE';
          try { fs.writeFileSync(process.argv[2], 'blocked'); }
          catch (err) { outsideCode = err && err.code ? String(err.code) : 'ERR'; }
          process.stdout.write('__CODE__' + outsideCode + '__END__');
        `,
        argv: [insideFile, outsideFile],
      });
      expect(result.exitCode).toBe(0);
      expect(result.transcript).toContain('__CODE__EPERM__END__');
      await expect(fsp.readFile(insideFile, 'utf8')).resolves.toBe('inside-ok');
      await expect(fsp.stat(outsideFile)).rejects.toMatchObject({ code: 'ENOENT' });

      await fsp.rm(path.join(cwd, '.linnya-tmp'), { recursive: true, force: true });
      const owned = await createMacOsSandboxedOwnedPtyCommandProcess({
        executablePath: '/bin/zsh',
        argv: ['-f', '-c', "cat <<'EOF'\npty-recreated-tmp\nEOF"],
        cwd: adjacent,
        conversationRoot: cwd,
        environment: readHostEnvironment(),
        permissionLevel: 'standard',
        terminalSize: { columns: 80, rows: 24 },
      });
      const transcript = observeTranscript(owned.terminal).complete;
      await expect(owned.rootExit).resolves.toMatchObject({ exitCode: 0 });
      await expect(owned.treeEmpty).resolves.toEqual({ status: 'succeeded' });
      expect((await transcript).toString('utf8')).toContain('pty-recreated-tmp');
      await expect(owned.release()).resolves.toEqual({ status: 'succeeded' });
      await expect(fsp.readdir(path.join(cwd, '.linnya-tmp'))).resolves.toEqual([]);
    });

    it('PTY 正常退出时通过 watchdog PID 快速收口，不空等 0.4 秒宽限期', async () => {
      const { cwd } = await createRunRoot();
      const owned = await createMacOsSandboxedOwnedPtyCommandProcess({
        executablePath: '/bin/zsh',
        argv: ['-f', '-c', 'echo hi'],
        cwd,
        conversationRoot: cwd,
        environment: readHostEnvironment(),
        permissionLevel: 'standard',
        terminalSize: { columns: 80, rows: 24 },
      });
      const transcript = observeTranscript(owned.terminal).complete;
      await expect(owned.rootExit).resolves.toMatchObject({ exitCode: 0 });
      const exitedAt = performance.now();
      await expect(owned.treeEmpty).resolves.toEqual({ status: 'succeeded' });
      expect(performance.now() - exitedAt).toBeLessThan(300);
      expect((await transcript).toString('utf8')).toContain('hi');
      await expect(owned.release()).resolves.toEqual({ status: 'succeeded' });
    });

    it('运行中取消响应 SIGTERM 的 PTY 命令时快速收口，不再无故多等 0.4 秒', async () => {
      const { cwd } = await createRunRoot();
      const owned = await createMacOsSandboxedOwnedPtyCommandProcess({
        executablePath: '/bin/zsh',
        argv: ['-f', '-c', 'echo "__LIVE__$$__"; exec /bin/sleep 10'],
        cwd,
        conversationRoot: cwd,
        environment: readHostEnvironment(),
        permissionLevel: 'standard',
        terminalSize: { columns: 80, rows: 24 },
      });
      const transcript = observeTranscript(owned.terminal);
      const liveMatch = await transcript.waitFor(/__LIVE__(\d+)__/u);
      const childPid = Number(liveMatch[1]);

      const cancelStartedAt = performance.now();
      await expect(owned.stopAndWaitForTreeEmpty()).resolves.toEqual({ status: 'succeeded' });
      const elapsedMs = performance.now() - cancelStartedAt;
      expect(elapsedMs).toBeLessThan(300);
      await expect(processIsAlive(childPid)).resolves.toBe(false);
      await transcript.complete;
      await expect(owned.release()).resolves.toEqual({ status: 'succeeded' });
    });

    it('PTY 下 nohup 后台后代由屏蔽 SIGHUP 的 watchdog 及时回收，不退化到 1.5 秒兜底', async () => {
      const { cwd } = await createRunRoot();
      const owned = await createMacOsSandboxedOwnedPtyCommandProcess({
        executablePath: '/bin/zsh',
        argv: ['-f', '-c', 'nohup /bin/sleep 5 >/dev/null 2>&1 & echo "__NOHUP__$!__hi__"'],
        cwd,
        conversationRoot: cwd,
        environment: readHostEnvironment(),
        permissionLevel: 'standard',
        terminalSize: { columns: 80, rows: 24 },
      });
      const transcript = observeTranscript(owned.terminal);
      const nohupMatch = await transcript.waitFor(/__NOHUP__(\d+)__hi__/u);
      const bgPid = Number(nohupMatch[1]);

      await expect(owned.rootExit).resolves.toMatchObject({ exitCode: 0 });
      const exitedAt = performance.now();
      await expect(owned.treeEmpty).resolves.toEqual({ status: 'succeeded' });
      const elapsedMs = performance.now() - exitedAt;
      // 保留真实的快速退出路径。$! 只证明已派生子进程，下面另测 nohup 确实就绪的路径。
      expect(elapsedMs).toBeLessThan(300);
      await expect(processIsAlive(bgPid)).resolves.toBe(false);
      await transcript.complete;
      await expect(owned.release()).resolves.toEqual({ status: 'succeeded' });
    });

    it.each([
      { behavior: '响应 TERM 时及时回收', ignoreTerm: false },
      { behavior: '忽略 TERM 时保留宽限期并强制回收', ignoreTerm: true },
    ])('根退出时成员快照漏报已就绪的 nohup 后代，$behavior', async ({ ignoreTerm }) => {
      const { cwd } = await createRunRoot();
      // 由 nohup 启动的进程自己报 PID，确保 HUP 处理已经生效。根进程等测试放行再退出。
      const owned = await createMacOsSandboxedOwnedPtyCommandProcess({
        executablePath: '/bin/zsh',
        argv: ['-f', '-c', `
          coproc /usr/bin/nohup /bin/sh -c '${ignoreTerm ? 'trap "" TERM;' : ''} echo "$$"; exec /bin/sleep 5' 2>/dev/null
          read -rp bg || exit 1
          echo "__NOHUP__\${bg}__hi__"
          read -r
        `],
        cwd,
        conversationRoot: cwd,
        environment: readHostEnvironment(),
        permissionLevel: 'standard',
        terminalSize: { columns: 80, rows: 24 },
      });
      const transcript = observeTranscript(owned.terminal);
      const listMembers = processGroup.listMacOsProcessGroupMembers;
      const probe = vi.spyOn(processGroup, 'listMacOsProcessGroupMembers');
      try {
        const match = await transcript.waitFor(/__NOHUP__(\d+)__hi__/u);
        const pid = Number(match[1]);
        // 重放 exec 窗口的一次漏报。进程、信号、后续查询和树空确认都走真实平台。
        probe.mockImplementationOnce(async groupId => {
          const members = await listMembers(groupId);
          return members === null ? null : members.filter(member => member !== pid);
        });
        await owned.interact({ type: 'submit', input: 'exit' });
        await expect(owned.rootExit).resolves.toMatchObject({ exitCode: 0 });
        const exitedAt = performance.now();
        await expect(owned.treeEmpty).resolves.toEqual({ status: 'succeeded' });
        const elapsedMs = performance.now() - exitedAt;
        expect(probe).toHaveBeenCalled();
        await expect(processIsAlive(pid)).resolves.toBe(false);
        if (ignoreTerm) {
          expect(elapsedMs).toBeGreaterThanOrEqual(350);
          expect(elapsedMs).toBeLessThan(1_500);
        } else {
          expect(elapsedMs).toBeLessThan(300);
        }
        await transcript.complete;
      } finally {
        probe.mockRestore();
        await expect(owned.release()).resolves.toEqual({ status: 'succeeded' });
      }
    });

    it('PTY 忽略 SIGTERM（含忽略 SIGHUP 的子孙）在宽限期后仍会被 watchdog 经 SIGKILL 强杀', async () => {
      const { cwd } = await createRunRoot();
      // 启动一个响应 SIGTERM 的父进程 + 一个同时忽略 SIGTERM 与 SIGHUP 的后代进程：
      // 父进程收到 SIGTERM 退出后会触发内核 SIGHUP，但后代仍继续存活，
      // 必须由屏蔽了 TERM/HUP 的 watchdog 在 0.4 秒宽限期满后发 SIGKILL 强杀。
      const owned = await createMacOsSandboxedOwnedPtyCommandProcess({
        executablePath: globalThis.process.execPath,
        argv: [
          '-e',
          `
            const { spawn } = require('node:child_process');
            const fs = require('node:fs');
            const path = require('node:path');
            const root = process.argv[1];
            const child = spawn(process.execPath, ['-e', \`
              const fs = require('node:fs');
              const path = require('node:path');
              process.on('SIGTERM', () => {});
              process.on('SIGHUP', () => {});
              fs.writeFileSync(path.join(process.argv[1], 'stubborn.pid'), String(process.pid));
              setInterval(() => {}, 1000);
            \`, root], { stdio: 'ignore' });
            process.on('SIGTERM', () => {
              fs.writeFileSync(path.join(root, 'parent.terminated'), 'SIGTERM');
              process.exit(0);
            });
            setInterval(() => {}, 1000);
          `,
          cwd,
        ],
        cwd,
        conversationRoot: cwd,
        environment: readHostEnvironment(),
        permissionLevel: 'standard',
        terminalSize: { columns: 80, rows: 24 },
      });
      const transcript = observeTranscript(owned.terminal).complete;
      const stubbornPidPath = path.join(cwd, 'stubborn.pid');
      await waitForFile(stubbornPidPath);
      const stubbornPid = Number((await fsp.readFile(stubbornPidPath, 'utf8')).trim());

      const stopStartedAt = performance.now();
      await expect(owned.stopAndWaitForTreeEmpty()).resolves.toEqual({ status: 'succeeded' });
      const elapsedMs = performance.now() - stopStartedAt;
      // 保留 0.4 秒宽限期给正常响应 SIGTERM 的进程，之后再由 watchdog 经 SIGKILL 强杀忽略 TERM 的后代。
      expect(elapsedMs).toBeGreaterThanOrEqual(350);
      expect(elapsedMs).toBeLessThan(1_500);
      await transcript;
      await expect(owned.release()).resolves.toEqual({ status: 'succeeded' });

      await expect(fsp.readFile(path.join(cwd, 'parent.terminated'), 'utf8')).resolves.toBe('SIGTERM');
      await expect(processIsAlive(stubbornPid)).resolves.toBe(false);
    });
  },
);

import { createServer } from 'node:http';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import type { CommandPermissionLevel } from '@app/schemas/commands';
import { afterEach, describe, expect, it } from 'vitest';

import { createMacOsSandboxedOwnedPipeCommandProcess } from '../createMacOsSandboxedOwnedPipeCommandProcess';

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

function collect(stream: NodeJS.ReadableStream): Promise<Buffer> {
  const chunks: Buffer[] = [];
  stream.on('data', (chunk: Buffer) => chunks.push(Buffer.from(chunk)));
  return new Promise<Buffer>((resolve, reject) => {
    stream.once('end', () => resolve(Buffer.concat(chunks)));
    stream.once('error', reject);
  });
}

async function createRunRoot(): Promise<{ readonly cwd: string; readonly adjacent: string }> {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'linnya-macos-sandboxed-owner-'));
  roots.push(root);
  const cwd = path.join(root, '对话 目录');
  const adjacent = path.join(root, '相邻目录');
  await Promise.all([
    fsp.mkdir(cwd, { recursive: true }),
    fsp.mkdir(adjacent, { recursive: true }),
  ]);
  return { cwd, adjacent };
}

async function exists(filePath: string): Promise<boolean> {
  try {
    await fsp.stat(filePath);
    return true;
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return false;
    throw error;
  }
}

async function runNode(input: {
  readonly cwd: string;
  readonly conversationRoot?: string;
  readonly permissionLevel: CommandPermissionLevel;
  readonly script: string;
  readonly argv?: readonly string[];
  readonly environment?: Readonly<Record<string, string>>;
}): Promise<{ readonly exitCode: number | null; readonly stdout: string; readonly stderr: string }> {
  const ownedProcess = await createMacOsSandboxedOwnedPipeCommandProcess({
    executablePath: globalThis.process.execPath,
    argv: ['-e', input.script, ...(input.argv ?? [])],
    cwd: input.cwd,
    conversationRoot: input.conversationRoot ?? input.cwd,
    environment: input.environment ?? readHostEnvironment(),
    permissionLevel: input.permissionLevel,
  });
  const stdout = collect(ownedProcess.stdout);
  const stderr = collect(ownedProcess.stderr);
  const rootExit = await ownedProcess.rootExit;
  await expect(ownedProcess.stopAndWaitForTreeEmpty()).resolves.toEqual({ status: 'succeeded' });
  const [stdoutBytes, stderrBytes] = await Promise.all([stdout, stderr]);
  await expect(ownedProcess.release()).resolves.toEqual({ status: 'succeeded' });
  return {
    exitCode: rootExit.exitCode,
    stdout: stdoutBytes.toString('utf8'),
    stderr: stderrBytes.toString('utf8'),
  };
}

async function runShell(input: {
  readonly shell: string;
  readonly conversationRoot: string;
  readonly cwd?: string;
  readonly permissionLevel: CommandPermissionLevel;
  readonly command: string;
}): Promise<{ readonly exitCode: number | null; readonly stdout: string; readonly stderr: string }> {
  const ownedProcess = await createMacOsSandboxedOwnedPipeCommandProcess({
    executablePath: input.shell,
    argv: ['-c', input.command],
    cwd: input.cwd ?? input.conversationRoot,
    conversationRoot: input.conversationRoot,
    environment: readHostEnvironment(),
    permissionLevel: input.permissionLevel,
  });
  const stdout = collect(ownedProcess.stdout);
  const stderr = collect(ownedProcess.stderr);
  const rootExit = await ownedProcess.rootExit;
  await expect(ownedProcess.stopAndWaitForTreeEmpty()).resolves.toEqual({ status: 'succeeded' });
  const [stdoutBytes, stderrBytes] = await Promise.all([stdout, stderr]);
  await expect(ownedProcess.release()).resolves.toEqual({ status: 'succeeded' });
  return {
    exitCode: rootExit.exitCode,
    stdout: stdoutBytes.toString('utf8'),
    stderr: stderrBytes.toString('utf8'),
  };
}

describe.skipIf(globalThis.process.platform !== 'darwin')(
  'macOS sandboxed process-group owned pipe process',
  () => {
    it('按只读、标准、完全访问冻结三档真实写入边界', async () => {
      const { cwd, adjacent } = await createRunRoot();
      const script = `
        const fs = require('node:fs');
        const outcomes = process.argv.slice(1).map(target => {
          try { fs.writeFileSync(target, 'written'); return 'written'; }
          catch { return 'denied'; }
        });
        process.stdout.write(JSON.stringify(outcomes));
      `;

      const readOnlyFiles = [path.join(cwd, 'read-only-cwd.txt'), path.join(adjacent, 'read-only-adjacent.txt')];
      const readOnly = await runNode({
        cwd,
        permissionLevel: 'read_only',
        script,
        argv: readOnlyFiles,
      });
      expect(readOnly.exitCode).toBe(0);
      expect(JSON.parse(readOnly.stdout)).toEqual(['denied', 'denied']);

      const standardFiles = [path.join(cwd, 'standard-cwd.txt'), path.join(adjacent, 'standard-adjacent.txt')];
      const standard = await runNode({
        cwd,
        permissionLevel: 'standard',
        script,
        argv: standardFiles,
      });
      expect(standard.exitCode).toBe(0);
      expect(JSON.parse(standard.stdout)).toEqual(['written', 'denied']);

      const standardFromExternalCwdFiles = [
        path.join(adjacent, 'external-cwd.txt'),
        path.join(cwd, 'conversation-root-from-external-cwd.txt'),
      ];
      const standardFromExternalCwd = await runNode({
        cwd: adjacent,
        conversationRoot: cwd,
        permissionLevel: 'standard',
        script,
        argv: standardFromExternalCwdFiles,
      });
      expect(standardFromExternalCwd.exitCode).toBe(0);
      expect(JSON.parse(standardFromExternalCwd.stdout)).toEqual(['denied', 'written']);

      const fullAccessFiles = [path.join(cwd, 'full-cwd.txt'), path.join(adjacent, 'full-adjacent.txt')];
      const fullAccess = await runNode({
        cwd,
        permissionLevel: 'full_access',
        script,
        argv: fullAccessFiles,
      });
      expect(fullAccess.exitCode).toBe(0);
      expect(JSON.parse(fullAccess.stdout)).toEqual(['written', 'written']);

      await expect(Promise.all([
        ...readOnlyFiles.map(exists),
        exists(standardFiles[1]),
        exists(standardFromExternalCwdFiles[0]),
      ])).resolves.toEqual([false, false, false, false]);
      await expect(Promise.all([
        fsp.readFile(standardFiles[0], 'utf8'),
        ...fullAccessFiles.map(file => fsp.readFile(file, 'utf8')),
        fsp.readFile(standardFromExternalCwdFiles[1], 'utf8'),
      ])).resolves.toEqual(['written', 'written', 'written', 'written']);
    });

    it('标准模式下 zsh 的 here document 可用，且不留下临时文件', async () => {
      const { cwd, adjacent } = await createRunRoot();
      const result = await runShell({
        shell: '/bin/zsh',
        conversationRoot: cwd,
        cwd: adjacent,
        permissionLevel: 'standard',
        command: "cat <<'EOF'\nheredoc-body\nEOF",
      });

      expect(result).toMatchObject({ exitCode: 0, stdout: 'heredoc-body\n', stderr: '' });
      await expect(fsp.readdir(cwd)).resolves.toEqual(['.linnya-tmp']);
      await expect(fsp.readdir(path.join(cwd, '.linnya-tmp'))).resolves.toEqual([]);
      await expect(fsp.readdir(adjacent)).resolves.toEqual([]);
    });

    it.each(['/bin/bash', '/bin/sh'])('标准模式下 %s 3.2 的 here document 只在 cwd 可写时可用，不为它放宽边界', async (shell) => {
      const { cwd, adjacent } = await createRunRoot();
      const inRoot = await runShell({
        shell,
        conversationRoot: cwd,
        permissionLevel: 'standard',
        command: "cat <<'EOF'\nheredoc-body\nEOF",
      });
      const fromAdjacent = await runShell({
        shell,
        conversationRoot: cwd,
        cwd: adjacent,
        permissionLevel: 'standard',
        command: "cat <<'EOF'\nheredoc-body\nEOF",
      });

      expect(inRoot).toMatchObject({ exitCode: 0, stdout: 'heredoc-body\n', stderr: '' });
      expect(fromAdjacent).toMatchObject({ exitCode: 1, stdout: '' });
      expect(fromAdjacent.stderr).toContain('cannot create temp file for here document');
      await expect(fsp.readdir(adjacent)).resolves.toEqual([]);
    });

    it('标准模式的临时目录落在对话目录内，其他位置仍不可写，冻结环境不变', async () => {
      const { cwd, adjacent } = await createRunRoot();
      const environment = { ...readHostEnvironment(), LINNYA_FROZEN_ENV_SAMPLE: 'kept' };
      const outside = path.join(adjacent, 'outside.txt');
      const result = await runNode({
        cwd: adjacent,
        conversationRoot: cwd,
        permissionLevel: 'standard',
        environment,
        script: `
          const fs = require('node:fs');
          const os = require('node:os');
          const path = require('node:path');
          const inside = path.join(os.tmpdir(), 'inside.txt');
          fs.writeFileSync(inside, 'x');
          let outside = 'written';
          try { fs.writeFileSync(process.argv[1], 'x'); } catch { outside = 'denied'; }
          let systemTmp = 'written';
          try { fs.writeFileSync('/tmp/linnya-sandbox-probe-' + process.pid, 'x'); } catch { systemTmp = 'denied'; }
          process.stdout.write(JSON.stringify({ inside, outside, systemTmp, kept: process.env.LINNYA_FROZEN_ENV_SAMPLE }));
        `,
        argv: [outside],
      });

      expect(result.exitCode).toBe(0);
      const realRoot = await fsp.realpath(cwd);
      const outcome = JSON.parse(result.stdout) as { inside: string; outside: string; systemTmp: string; kept: string };
      expect(await fsp.realpath(outcome.inside)).toBe(path.join(realRoot, '.linnya-tmp', 'inside.txt'));
      expect(outcome).toMatchObject({ outside: 'denied', systemTmp: 'denied', kept: 'kept' });
    });

    it('只读模式不创建临时目录，也不改变写入边界', async () => {
      const { cwd } = await createRunRoot();
      const result = await runShell({
        shell: '/bin/zsh',
        conversationRoot: cwd,
        permissionLevel: 'read_only',
        command: "cat <<'EOF'\nheredoc-body\nEOF",
      });

      expect(result.exitCode).not.toBe(0);
      await expect(fsp.readdir(cwd)).resolves.toEqual([]);
    });

    it('保留冻结环境，并在标准模式保持本地网络开放', async () => {
      const { cwd } = await createRunRoot();
      const server = createServer((_request, response) => {
        response.end('linnya-network-open');
      });
      await new Promise<void>((resolve, reject) => {
        server.once('error', reject);
        server.listen(0, '127.0.0.1', resolve);
      });
      try {
        const address = server.address();
        if (!address || typeof address === 'string') throw new Error('HTTP test server has no TCP port');
        const environment = {
          ...readHostEnvironment(),
          LINNYA_FROZEN_ENV_SAMPLE: '中文 value with spaces',
        };
        const result = await runNode({
          cwd,
          permissionLevel: 'standard',
          environment,
          script: `
            const http = require('node:http');
            http.get(process.argv[1], response => {
              let body = '';
              response.setEncoding('utf8');
              response.on('data', chunk => { body += chunk; });
              response.on('end', () => process.stdout.write(JSON.stringify({
                body,
                environment: process.env.LINNYA_FROZEN_ENV_SAMPLE,
              })));
            }).on('error', error => { throw error; });
          `,
          argv: [`http://127.0.0.1:${address.port}/probe`],
        });
        expect(result.exitCode).toBe(0);
        expect(JSON.parse(result.stdout)).toEqual({
          body: 'linnya-network-open',
          environment: '中文 value with spaces',
        });
      } finally {
        await new Promise<void>((resolve, reject) => {
          server.close(error => error ? reject(error) : resolve());
        });
      }
    });

    it('把复杂 argv 原样交给用户进程，不重新解释成 Shell 语法', async () => {
      const { cwd } = await createRunRoot();
      const argumentsToPreserve = [
        '',
        'space value',
        "single'quote",
        '$(touch should-not-run)',
        'line one\nline two',
        '中文/路径',
      ];
      const result = await runNode({
        cwd,
        permissionLevel: 'standard',
        script: 'process.stdout.write(JSON.stringify(process.argv.slice(1)))',
        argv: argumentsToPreserve,
      });
      expect(result.exitCode).toBe(0);
      expect(JSON.parse(result.stdout)).toEqual(argumentsToPreserve);
      await expect(fsp.stat(path.join(cwd, 'should-not-run'))).rejects.toMatchObject({ code: 'ENOENT' });
    });

    it('sandbox 后续 spawn 失败时不会裸跑，并在 reset 后允许下一条命令启动', async () => {
      const { cwd } = await createRunRoot();
      await expect(createMacOsSandboxedOwnedPipeCommandProcess({
        executablePath: globalThis.process.execPath,
        argv: [],
        cwd: path.join(cwd, 'missing-working-directory'),
        conversationRoot: cwd,
        environment: readHostEnvironment(),
        permissionLevel: 'standard',
      })).rejects.toMatchObject({
        name: 'MacOsOwnedPipeCommandProcessLaunchError',
        stage: 'process_owner',
        cause: { code: 'ENOENT' },
      });

      const recovered = await runNode({
        cwd,
        permissionLevel: 'standard',
        script: "process.stdout.write('recovered')",
      });
      expect(recovered).toMatchObject({ exitCode: 0, stdout: 'recovered' });
    });

    it('标准档使用 ZDOTDIR 探针时 .zshenv 执行 0 次（沙箱外与沙箱内均不执行）', async () => {
      const { cwd, adjacent } = await createRunRoot();
      const zdotdir = path.join(adjacent, 'zdotdir');
      const outsideProbeLog = path.join(adjacent, 'zshenv-outside.log');
      await fsp.mkdir(zdotdir, { recursive: true });
      await fsp.writeFile(
        path.join(zdotdir, '.zshenv'),
        [
          `print -r -- "pid=$$ ppid=$PPID" >> '${outsideProbeLog}' 2>/dev/null || true`,
          'print -u2 -- "[zshenv-probe] pid=$$ ppid=$PPID"',
        ].join('\n'),
        'utf8',
      );
      const probeEnv = { ...readHostEnvironment(), ZDOTDIR: zdotdir };

      // 1) 模拟生产 macOS Shell 合同：/bin/zsh -f -c <command>
      const zshOwned = await createMacOsSandboxedOwnedPipeCommandProcess({
        executablePath: '/bin/zsh',
        argv: ['-f', '-c', 'echo pipe-zsh-ok'],
        cwd,
        conversationRoot: cwd,
        environment: probeEnv,
        permissionLevel: 'standard',
      });
      const zshStdout = collect(zshOwned.stdout);
      const zshStderr = collect(zshOwned.stderr);
      await expect(zshOwned.rootExit).resolves.toMatchObject({ exitCode: 0 });
      await expect(zshOwned.stopAndWaitForTreeEmpty()).resolves.toEqual({ status: 'succeeded' });
      expect((await zshStdout).toString('utf8')).toBe('pipe-zsh-ok\n');
      expect((await zshStderr).toString('utf8')).toBe('');
      await expect(zshOwned.release()).resolves.toEqual({ status: 'succeeded' });

      // 2) 直接执行非 zsh 可执行文件也不应经过任何隐式 zsh -c 包装
      const nodeResult = await runNode({
        cwd,
        permissionLevel: 'standard',
        environment: probeEnv,
        script: "process.stdout.write('pipe-node-ok')",
      });
      expect(nodeResult).toEqual({ exitCode: 0, stdout: 'pipe-node-ok', stderr: '' });
      await expect(exists(outsideProbeLog)).resolves.toBe(false);

      // 3) 对照验证探针本身有效：不带 -f 的 full_access zsh 会触发一次 .zshenv
      const controlOwned = await createMacOsSandboxedOwnedPipeCommandProcess({
        executablePath: '/bin/zsh',
        argv: ['-c', 'echo control-ok'],
        cwd,
        conversationRoot: cwd,
        environment: probeEnv,
        permissionLevel: 'full_access',
      });
      const controlStdout = collect(controlOwned.stdout);
      const controlStderr = collect(controlOwned.stderr);
      await expect(controlOwned.rootExit).resolves.toMatchObject({ exitCode: 0 });
      await expect(controlOwned.stopAndWaitForTreeEmpty()).resolves.toEqual({ status: 'succeeded' });
      expect((await controlStdout).toString('utf8')).toBe('control-ok\n');
      expect((await controlStderr).toString('utf8')).toContain('[zshenv-probe]');
      await expect(exists(outsideProbeLog)).resolves.toBe(true);
      await expect(controlOwned.release()).resolves.toEqual({ status: 'succeeded' });
    });

    it('标准档拒绝越界写入返回 EPERM，且会话中途删除 .linnya-tmp 后下一次命令会自动重建', async () => {
      const { cwd, adjacent } = await createRunRoot();
      const insideFile = path.join(cwd, 'inside-ok.txt');
      const outsideFile = path.join(adjacent, 'outside-eperm.txt');

      const first = await runNode({
        cwd,
        conversationRoot: cwd,
        permissionLevel: 'standard',
        script: `
          const fs = require('node:fs');
          fs.writeFileSync(process.argv[1], 'ok');
          let outsideCode = 'NONE';
          try { fs.writeFileSync(process.argv[2], 'blocked'); }
          catch (err) { outsideCode = err && err.code ? String(err.code) : 'ERR'; }
          process.stdout.write(JSON.stringify({ outsideCode }));
        `,
        argv: [insideFile, outsideFile],
      });
      expect(first.exitCode).toBe(0);
      expect(JSON.parse(first.stdout)).toEqual({ outsideCode: 'EPERM' });
      await expect(fsp.readFile(insideFile, 'utf8')).resolves.toBe('ok');
      await expect(exists(outsideFile)).resolves.toBe(false);
      await expect(exists(path.join(cwd, '.linnya-tmp'))).resolves.toBe(true);

      // 会话中途删除 .linnya-tmp
      await fsp.rm(path.join(cwd, '.linnya-tmp'), { recursive: true, force: true });
      await expect(exists(path.join(cwd, '.linnya-tmp'))).resolves.toBe(false);

      // 下一条标准档命令应自动重建 .linnya-tmp，here document 正常工作，且越界写仍报 EPERM
      const second = await runShell({
        shell: '/bin/zsh',
        conversationRoot: cwd,
        cwd: adjacent,
        permissionLevel: 'standard',
        command: "cat <<'EOF'\nrecreated-tmp-ok\nEOF",
      });
      expect(second).toMatchObject({ exitCode: 0, stdout: 'recreated-tmp-ok\n', stderr: '' });
      await expect(exists(path.join(cwd, '.linnya-tmp'))).resolves.toBe(true);

      const third = await runNode({
        cwd: adjacent,
        conversationRoot: cwd,
        permissionLevel: 'standard',
        script: `
          const fs = require('node:fs');
          let code = 'NONE';
          try { fs.writeFileSync(process.argv[1], 'blocked'); }
          catch (err) { code = err && err.code ? String(err.code) : 'ERR'; }
          process.stdout.write(code);
        `,
        argv: [outsideFile],
      });
      expect(third).toMatchObject({ exitCode: 0, stdout: 'EPERM' });
      await expect(exists(outsideFile)).resolves.toBe(false);
    });
  },
);

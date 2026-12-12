import { randomUUID } from 'node:crypto';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { createMacOsProcessGroupOwnedPipeProcess } from '../createMacOsProcessGroupOwnedPipeProcess';
import * as ownedMacOsProcessGroup from '../functions/ownedMacOsProcessGroup';

const fixturePath = path.resolve(
  globalThis.process.cwd(),
  'scripts/e2e/shell-tool/fixtures/process-trees/macos-process-group-tree.cjs',
);
// EOF 路径的 watchdog 先 sleep 0.4 秒才 KILL 自己；解除路径必须明显早于这个下限。
const RELEASED_WATCHDOG_TREE_EMPTY_MS = 300;
const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map(root => fsp.rm(root, { recursive: true, force: true })));
});

async function createRunRoot(): Promise<string> {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'linnya-macos-owned-process-'));
  roots.push(root);
  return root;
}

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

describe.skipIf(globalThis.process.platform !== 'darwin')(
  'macOS process-group owned pipe process',
  () => {
    it('根进程自然退出后仍收掉存活后代，并分别等待双流、tree empty 和资源释放', async () => {
      const runRoot = await createRunRoot();
      const ownedProcess = await createMacOsProcessGroupOwnedPipeProcess({
        executablePath: globalThis.process.execPath,
        argv: [fixturePath, runRoot, randomUUID(), 'root-exit'],
        cwd: runRoot,
        environment: readHostEnvironment(),
      });
      const stdout = collect(ownedProcess.stdout);
      const stderr = collect(ownedProcess.stderr);

      await expect(ownedProcess.rootExit).resolves.toMatchObject({ exitCode: 23, signal: null });
      await expect(ownedProcess.treeEmpty).resolves.toMatchObject({
        status: 'succeeded',
      });
      // 仍有后代时 watchdog 不能被提前解除：后代收到的是整组 TERM，而不是宽限期后的兜底 KILL。
      for (const role of ['child', 'grandchild']) {
        await expect(fsp.readFile(path.join(runRoot, `${role}.terminated`), 'utf8')).resolves.toBe('SIGTERM');
      }
      await expect(ownedProcess.rootClose).resolves.toBeUndefined();
      await expect(Promise.all([stdout, stderr])).resolves.toEqual([
        expect.any(Buffer),
        expect.any(Buffer),
      ]);
      await expect(ownedProcess.release()).resolves.toEqual({ status: 'succeeded' });
      await expect(ownedProcess.release()).resolves.toEqual({ status: 'succeeded' });
    });

    it('根进程自然退出且组内只剩 watchdog 时立即确认 tree empty，不等待宽限期', async () => {
      const runRoot = await createRunRoot();
      const ownedProcess = await createMacOsProcessGroupOwnedPipeProcess({
        executablePath: globalThis.process.execPath,
        argv: ['-e', 'process.stdout.write("done")'],
        cwd: runRoot,
        environment: readHostEnvironment(),
      });
      const stdout = collect(ownedProcess.stdout);
      const stderr = collect(ownedProcess.stderr);

      await expect(ownedProcess.rootExit).resolves.toMatchObject({ exitCode: 0, signal: null });
      const rootExitedAt = performance.now();
      await expect(ownedProcess.treeEmpty).resolves.toEqual({ status: 'succeeded' });
      expect(performance.now() - rootExitedAt).toBeLessThan(RELEASED_WATCHDOG_TREE_EMPTY_MS);
      await expect(stdout).resolves.toEqual(Buffer.from('done'));
      await stderr;
      await expect(ownedProcess.release()).resolves.toEqual({ status: 'succeeded' });
    });

    it('release 会先走同一条幂等收树链，不能把资源关闭冒充 tree-empty', async () => {
      const runRoot = await createRunRoot();
      const ownedProcess = await createMacOsProcessGroupOwnedPipeProcess({
        executablePath: globalThis.process.execPath,
        argv: [fixturePath, runRoot, randomUUID(), 'ignore-term'],
        cwd: runRoot,
        environment: readHostEnvironment(),
      });
      const stdout = collect(ownedProcess.stdout);
      const stderr = collect(ownedProcess.stderr);

      await expect(ownedProcess.release()).resolves.toEqual({ status: 'succeeded' });
      await Promise.all([stdout, stderr]);
      await expect(ownedProcess.stopAndWaitForTreeEmpty()).resolves.toEqual({ status: 'succeeded' });
    });

    it('并发停止只执行一条收树链，忽略 TERM 的后代会在有限时间内归零', async () => {
      const runRoot = await createRunRoot();
      const runToken = randomUUID();
      const ownedProcess = await createMacOsProcessGroupOwnedPipeProcess({
        executablePath: globalThis.process.execPath,
        argv: [fixturePath, runRoot, runToken, 'ignore-term'],
        cwd: runRoot,
        environment: readHostEnvironment(),
      });
      const stdout = collect(ownedProcess.stdout);
      const stderr = collect(ownedProcess.stderr);

      try {
        // 启动闸门只保证 watchdog 就绪。身份文件在注册信号处理器前写入，首个心跳才证明孙进程已能忽略 TERM。
        const grandchildPid = await vi.waitFor(async () => {
          const heartbeat = await fsp.readFile(path.join(runRoot, 'grandchild.heartbeat.log'), 'utf8');
          const [token, role, pid] = heartbeat.split('\t', 3);
          expect([token, role]).toEqual([runToken, 'grandchild']);
          expect(Number(pid)).toBeGreaterThan(0);
          return Number(pid);
        }, { timeout: 3_000 });

        const startedAt = performance.now();
        const firstStop = ownedProcess.stopAndWaitForTreeEmpty();
        const secondStop = ownedProcess.stopAndWaitForTreeEmpty();
        expect(secondStop).toBe(firstStop);
        await expect(firstStop).resolves.toEqual({ status: 'succeeded' });
        const elapsedMs = performance.now() - startedAt;

        // 父子进程捕获 TERM 后主动 exit(0)，只有孙进程要等宽限期结束才被强杀。
        await expect(ownedProcess.rootExit).resolves.toEqual({ exitCode: 0, signal: null });
        for (const role of ['parent', 'child']) {
          await expect(fsp.readFile(path.join(runRoot, `${role}.terminated`), 'utf8')).resolves.toBe('SIGTERM');
        }
        expect(elapsedMs).toBeGreaterThanOrEqual(350);
        expect(elapsedMs).toBeLessThan(1_500);
        expect(() => globalThis.process.kill(grandchildPid, 0)).toThrow(/ESRCH/u);
        await Promise.all([stdout, stderr]);
      } finally {
        await expect(ownedProcess.release()).resolves.toEqual({ status: 'succeeded' });
      }
    });

    it('可信 executable 不存在时在 readiness 前失败，不把 wrapper 当成用户进程成功', async () => {
      const runRoot = await createRunRoot();
      await expect(createMacOsProcessGroupOwnedPipeProcess({
        executablePath: path.join(runRoot, 'missing-shell'),
        argv: [],
        cwd: runRoot,
        environment: {},
      })).rejects.toThrow(/before readiness|closed before readiness/u);
    });

    it('启动阶段 owner 结束时关闭闸门，不放行用户代码后再补做清理', async () => {
      const runRoot = await createRunRoot();
      const sideEffectPath = path.join(runRoot, 'must-not-exist.txt');
      const controller = new AbortController();
      const launch = createMacOsProcessGroupOwnedPipeProcess({
        executablePath: globalThis.process.execPath,
        argv: ['-e', 'require("node:fs").writeFileSync(process.argv[1], "ran")', sideEffectPath],
        cwd: runRoot,
        environment: readHostEnvironment(),
      }, { abortSignal: controller.signal });

      controller.abort();
      await expect(launch).rejects.toMatchObject({ name: 'AbortError' });
      await expect(fsp.stat(sideEffectPath)).rejects.toMatchObject({ code: 'ENOENT' });
    });

    it('根进程退出时在 exit 回调当下同步发起 pgrep，与慢速排空的 stdout 重叠执行', async () => {
      const runRoot = await createRunRoot();
      const payload = 'A'.repeat(256 * 1024);
      let pgrepStartedAt: number | undefined;
      const realListMembers = ownedMacOsProcessGroup.listMacOsProcessGroupMembers;
      const probeSpy = vi.spyOn(ownedMacOsProcessGroup, 'listMacOsProcessGroupMembers')
        .mockImplementation((processGroupId) => {
          pgrepStartedAt = performance.now();
          return realListMembers(processGroupId);
        });

      try {
        const ownedProcess = await createMacOsProcessGroupOwnedPipeProcess({
          executablePath: globalThis.process.execPath,
          argv: ['-e', 'process.stdout.write("A".repeat(256 * 1024))'],
          cwd: runRoot,
          environment: readHostEnvironment(),
        });

        let rootExitResolvedAt = 0;
        void ownedProcess.rootExit.then(() => {
          rootExitResolvedAt = performance.now();
        });

        // 模拟慢消费端：收到每块后暂缓 15 ms 再恢复，拉长排空窗口以便验证重叠。
        const stdoutChunks: Buffer[] = [];
        const stdoutDrained = new Promise<number>((resolve, reject) => {
          ownedProcess.stdout.on('data', (chunk: Buffer) => {
            stdoutChunks.push(Buffer.from(chunk));
            ownedProcess.stdout.pause();
            setTimeout(() => ownedProcess.stdout.resume(), 15);
          });
          ownedProcess.stdout.once('end', () => resolve(performance.now()));
          ownedProcess.stdout.once('error', reject);
        });
        const stderr = collect(ownedProcess.stderr);

        await expect(ownedProcess.rootExit).resolves.toMatchObject({ exitCode: 0, signal: null });
        const treeEmptyAt = await ownedProcess.treeEmpty.then((result) => {
          expect(result).toEqual({ status: 'succeeded' });
          return performance.now();
        });
        const stdoutEndedAt = await stdoutDrained;
        await stderr;
        await expect(ownedProcess.rootClose).resolves.toBeUndefined();
        await expect(ownedProcess.release()).resolves.toEqual({ status: 'succeeded' });

        expect(Buffer.concat(stdoutChunks)).toEqual(Buffer.from(payload));
        expect(probeSpy).toHaveBeenCalledTimes(1);
        expect(pgrepStartedAt).toBeDefined();
        // pgrep 在 child 'exit' 同步回调中即已发起（不晚于 rootExit promise 微任务），
        // 且早于 stdout 排空完成，从而与输出排空并发重叠。
        expect(pgrepStartedAt!).toBeLessThanOrEqual(rootExitResolvedAt);
        expect(pgrepStartedAt!).toBeLessThan(stdoutEndedAt);
        expect(treeEmptyAt - rootExitResolvedAt).toBeLessThan(RELEASED_WATCHDOG_TREE_EMPTY_MS);
      } finally {
        probeSpy.mockRestore();
      }
    });

    it('根退出时空快照漏报已就绪的 nohup 后代，仍及时回收并确认树空', async () => {
      const runRoot = await createRunRoot();
      // 模拟 exec 窗口中的一次漏报。nohup 后代自己报告 PID 后根才退出，避免靠 HUP 误过。
      const probe = vi.spyOn(ownedMacOsProcessGroup, 'listMacOsProcessGroupMembers')
        .mockResolvedValueOnce([]);
      try {
        const ownedProcess = await createMacOsProcessGroupOwnedPipeProcess({
          executablePath: '/bin/zsh',
          argv: ['-f', '-c', `
            coproc /usr/bin/nohup /bin/sh -c 'echo "$$"; exec /bin/sleep 5' 2>/dev/null
            read -rp bg || exit 1
            echo "$bg"
          `],
          cwd: runRoot,
          environment: readHostEnvironment(),
        });
        const stdout = collect(ownedProcess.stdout);
        const stderr = collect(ownedProcess.stderr);
        await expect(ownedProcess.rootExit).resolves.toMatchObject({ exitCode: 0 });
        const rootExitedAt = performance.now();
        await expect(ownedProcess.treeEmpty).resolves.toEqual({ status: 'succeeded' });
        const elapsedMs = performance.now() - rootExitedAt;
        const pid = Number((await stdout).toString('utf8').trim());
        await stderr;
        await expect(ownedProcess.release()).resolves.toEqual({ status: 'succeeded' });
        expect(probe).toHaveBeenCalled();
        expect(pid).toBeGreaterThan(0);
        expect(() => globalThis.process.kill(pid, 0)).toThrow(/ESRCH/u);
        expect(elapsedMs).toBeLessThan(RELEASED_WATCHDOG_TREE_EMPTY_MS);
      } finally {
        probe.mockRestore();
      }
    });

    it('根进程退出但后台后代继续持有 stdout 时，立即探测到后代并收净整棵树', async () => {
      const runRoot = await createRunRoot();
      const ownedProcess = await createMacOsProcessGroupOwnedPipeProcess({
        executablePath: '/bin/zsh',
        argv: ['-f', '-c', '/bin/sleep 5 & echo "__BG__$!__hi__"'],
        cwd: runRoot,
        environment: readHostEnvironment(),
      });
      const stdout = collect(ownedProcess.stdout);
      const stderr = collect(ownedProcess.stderr);

      await expect(ownedProcess.rootExit).resolves.toMatchObject({ exitCode: 0, signal: null });
      await expect(ownedProcess.treeEmpty).resolves.toEqual({ status: 'succeeded' });
      const output = (await stdout).toString('utf8');
      await stderr;
      await expect(ownedProcess.rootClose).resolves.toBeUndefined();
      await expect(ownedProcess.release()).resolves.toEqual({ status: 'succeeded' });

      const match = /__BG__(\d+)__hi__/u.exec(output);
      expect(match?.[1]).toBeDefined();
      const childPid = Number(match?.[1]);
      expect(() => globalThis.process.kill(childPid, 0)).toThrow(/ESRCH/u);
    });
  },
);

import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { probeStartupMs, ProbeError, repoRoot } from '../definitions/probeContract.mjs';
import { observeTree, readProcessTable, sameProcess } from '../infrastructure/processTree.mjs';
import { buildTimeoutMs } from '../orchestration/probeBuild.mjs';

const exec = promisify(execFile);
const bin = fileURLToPath(new URL('../bin/probe.mjs', import.meta.url));
// up / restart 遇到过期产物会先在锁内构建（最长 buildTimeoutMs），再等实例按阶段启动（probeStartupMs），两段都有探针
// 自己的结构化超时。干净的 CI 机器上首次 up 必然要构建，进程上限按这两段留足，余量给 restart 先停旧实例；
// 其他命令仍是 75 秒，只防探针卡死。
const PROBE_COMMAND_TIMEOUT_MS = 75_000;
const PROBE_START_TIMEOUT_MS = buildTimeoutMs + probeStartupMs + 60_000;
const PROBE_LOG_FILES = ['supervisor.log', 'vite.log', 'desktop.log', 'renderer.jsonl'];

function frontPid() {
  const app = execFileSync('/usr/bin/lsappinfo', ['front'], { encoding: 'utf8' }).trim();
  const info = execFileSync('/usr/bin/lsappinfo', ['info', '-only', 'pid', app], { encoding: 'utf8' });
  return Number(info.match(/"?pid"?\s*=\s*(\d+)/)?.[1]);
}

export function acceptance(name, { sampleInterval = 150, evidence } = {}) {
  const seenFront = new Set();
  const owned = new Map();
  const steps = [];
  const probe = async (command, ...args) => {
    const timeout = ['up', 'restart'].includes(command) ? PROBE_START_TIMEOUT_MS : PROBE_COMMAND_TIMEOUT_MS;
    const options = { cwd: repoRoot, timeout, maxBuffer: 4 * 1024 * 1024 };
    let raw;
    try {
      ({ stdout: raw } = await exec(process.execPath, [bin, command, '--name', name, ...args], options));
    } catch (error) {
      if (!error.stdout) throw error;
      raw = error.stdout;
    }
    const result = JSON.parse(raw);
    if (evidence) {
      steps.push({ command, args, result });
      // stop --clean 会删除实例目录，附件必须在命令返回时就保存。
      for (const artifact of result.artifacts ?? []) evidence.artifact(artifact.path, command);
    }
    if (['up', 'restart'].includes(command) && result.ok) {
      for (const [pid, process] of observeTree(result.supervisor)) owned.set(pid, process);
      for (const [pid, process] of observeTree(result.electron)) owned.set(pid, process);
    }
    return result;
  };
  const run = async (...args) => {
    const result = await probe(...args);
    if (!result.ok) {
      // 跟手比较是已采样后的业务断言；找不到目标、超时等仍是运行错误。
      if (result.error.code === 'FOLLOW_MISMATCH') assert.fail(result.error.message);
      throw new ProbeError(result.error.code, result.error.message, result.error.hint, result.error.details);
    }
    return result;
  };
  const sample = () => seenFront.add(frontPid());
  sample();
  const timer = setInterval(sample, sampleInterval);
  return {
    name, run, probe,
    async finish({ clean = false } = {}) {
      try {
        const stop = await run('stop', ...(clean ? ['--clean'] : []));
        // 失败时实例保留在本机，但 CI 机器随任务销毁；启动与运行日志随证据带走，才能看出慢在哪一步、错在哪里。
        // 实例没起来时部分日志不存在，只带已写出的。
        if (!clean && evidence) {
          for (const file of PROBE_LOG_FILES.map(name => join(stop.root, 'logs', name)).filter(existsSync)) {
            evidence.artifact(file, `probe-${basename(file)}`);
          }
        }
        const table = readProcessTable();
        assert.deepEqual([...owned.values()].filter(entry => sameProcess(entry, table)).map(entry => entry.pid), []);
        assert.deepEqual(stop.cleanup?.remaining ?? [], []);
        assert.ok(seenFront.size > 0 && [...seenFront].every(Number.isSafeInteger));
        assert.deepEqual([...seenFront].filter(pid => owned.has(pid)), []);
        return { stopped: stop.ms, cleanup: stop.cleanup, observed: owned.size, foregroundPids: [...seenFront] };
      } finally {
        clearInterval(timer);
        evidence?.json('probe-steps', steps);
      }
    },
  };
}

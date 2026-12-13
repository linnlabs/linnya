import { execFileSync, spawn } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { createInterface } from 'node:readline';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { planLocalCiFrontend, runLocalCiFrontend } from '../orchestration/localCiFrontend';

let home: string;
const cleanups: (() => Promise<void>)[] = [];

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'local-ci-lock-'));
});

afterEach(async () => {
  await Promise.all(cleanups.splice(0).map(cleanup => cleanup()));
  rmSync(home, { recursive: true, force: true });
});

function repository(name: string, plugin = false): string {
  const root = join(home, name);
  const workflows = join(root, '.github', 'workflows');
  mkdirSync(workflows, { recursive: true });
  const suite = join(root, 'scripts/e2e/frontend-suite');
  mkdirSync(suite, { recursive: true });
  copyFileSync(join(import.meta.dirname, 'fixtures/frontendQuick.mjs'), join(suite, 'local-ci.mjs'));
  if (plugin) writeFileSync(join(root, 'plugin'), '');
  // 保留预检会选择的真实任务名，用构建生成文件验证前端选择不会受污染。
  writeFileSync(join(workflows, 'ci.yml'), [
    'jobs:',
    '  architecture:',
    '    runs-on: ubuntu-latest',
    '    steps:',
    '      - name: Lint code',
    '        run: touch built && echo ran >> "$HOME/jobs"',
  ].join('\n'));
  const git = (...args: string[]) => execFileSync('git', args, { cwd: root, env: { ...process.env, HOME: home } });
  git('init', '-q', '-b', 'main');
  git('add', '.');
  git('-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-qm', name);
  return root;
}

function start(root: string, mode: 'hold' | 'run', ...args: string[]) {
  const fixture = join(import.meta.dirname, 'fixtures', 'localCiLock.ts');
  const child = spawn(process.execPath, ['--import', 'tsx', fixture, mode, root, ...args], {
    env: { ...process.env, HOME: home, USERPROFILE: home, TMPDIR: home, PATH: `${home}${delimiter}${process.env.PATH}` },
  });
  const output = createInterface({ input: child.stdout });
  let errors = '';
  child.stderr.setEncoding('utf8').on('data', chunk => { errors += chunk; });
  const firstLine = new Promise<string>(resolve => {
    output.once('line', resolve);
    output.once('close', () => resolve(errors));
  });
  const finished = new Promise<void>(resolve => child.once('close', () => resolve()));
  cleanups.push(async () => {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    await finished;
  });
  return {
    child, firstLine,
    async expectExit(signal?: NodeJS.Signals, code = 0) {
      await finished;
      expect(child.signalCode, errors).toBe(signal ?? null);
      expect(child.exitCode, errors).toBe(signal ? null : code);
    },
  };
}

it.each([
  ['正常结束', '--no-reuse'],
  ['强杀', '--working-copy'],
])('另一工作目录的全量等到持锁进程%s才执行', async (end, option) => {
  const root = repository('first');
  const owner = start(root, 'hold');
  const commit = await owner.firstLine;
  expect(commit).toMatch(/^[a-f0-9]{40}$/u);
  const other = repository('second');
  const next = start(other, 'run', option);
  const waiting = await next.firstLine;
  expect(waiting).toContain(`工作目录 ${root}，提交 ${commit}`);
  expect(waiting).toMatch(/开始时间 \d{4}-\d\d-\d\dT\d\d:\d\d:\d\d/u);
  expect(existsSync(join(other, '_dev_data'))).toBe(false);
  expect(existsSync(join(home, 'jobs'))).toBe(false);
  if (end === '强杀') owner.child.kill('SIGKILL');
  else owner.child.stdin.end();
  await owner.expectExit(end === '强杀' ? 'SIGKILL' : undefined);
  await next.expectExit();
  expect(readFileSync(join(home, 'jobs'), 'utf8')).toBe('ran\n');
  if (option === '--working-copy') expect(existsSync(join(home, 'frontend'))).toBe(false);
  expect(existsSync(join(home, '.local', 'share', 'linnya', 'ci-local', 'owner.txt'))).toBe(false);
}, 30_000);

it('Ctrl+C 只取消等待，原持锁者仍独占，退出后新全量可接手', async () => {
  const owner = start(repository('first'), 'hold');
  await owner.firstLine;
  const root = repository('second');
  const cancelled = start(root, 'run');
  expect(await cancelled.firstLine).toContain('等待本机全量 CI');
  cancelled.child.kill('SIGINT');
  await cancelled.expectExit('SIGINT');
  const next = start(root, 'run');
  expect(await next.firstLine).toContain('等待本机全量 CI');
  owner.child.stdin.end();
  await owner.expectExit();
  await next.expectExit();
  expect(readFileSync(join(home, 'jobs'), 'utf8')).toBe('ran\n');
}, 30_000);

it('全量持锁期间，带工作副本的预检仍能直接完成', async () => {
  const owner = start(repository('first'), 'hold');
  await owner.firstLine;
  const preflight = start(repository('second'), 'run', '--working-copy', '--changed', 'HEAD');
  await preflight.expectExit();
  expect(readFileSync(join(home, 'jobs'), 'utf8')).toBe('ran\n');
  owner.child.stdin.end();
  await owner.expectExit();
}, 15_000);

it.each(['--changed HEAD', '--workflow ci', '--job architecture', '--in-place', '--list'])('%s 不创建全量锁也不选前端场景', async args => {
  const run = start(repository('partial'), 'run', ...args.split(' '));
  await run.expectExit();
  expect(existsSync(join(home, '.local', 'share', 'linnya', 'ci-local'))).toBe(false);
  expect(existsSync(join(home, 'jobs'))).toBe(!args.includes('--list'));
  expect(existsSync(join(home, 'frontend'))).toBe(false);
}, 15_000);

it.runIf(process.platform === 'darwin')('干净全量在构建前选场景，工作流全复用仍须实跑，漏跑阻止通过并记入历史', async () => {
  const root = repository('frontend-ci', true);
  // 合成检出没有真实依赖，记录补装命令，不能让测试访问包仓库。
  writeFileSync(join(home, 'pnpm'), '#!/bin/sh\necho "$@" >> "$HOME/install"\n', { mode: 0o755 });
  const logs = join(root, '_dev_data/ci-local');
  const last = () => JSON.parse(readFileSync(join(logs, 'history.jsonl'), 'utf8').trim().split('\n').at(-1)!);
  await start(root, 'run').expectExit();
  expect(last()).toMatchObject({ clean: true, fullRun: true, passed: true });
  // 用不同目录模拟下一轮，避免依赖时间戳跨秒。
  renameSync(join(logs, last().run), join(logs, '2026-01-01T00-00-00'));
  writeFileSync(join(home, 'omit'), '');
  await start(root, 'run').expectExit(undefined, 1);
  expect(last()).toMatchObject({ passed: false, reusedLanes: 1, failedSteps: [{ step: '本地 CI › 前端快速验收' }] });
  const summary = JSON.parse(readFileSync(join(logs, last().run, 'summary.json'), 'utf8'));
  expect(summary.frontendPlan.ids).toEqual(['card', 'reader']);
  expect(summary.results.at(-1)).toMatchObject({ key: 'local/frontend-quick', outcome: 'failure' });
  expect(readFileSync(join(home, 'jobs'), 'utf8')).toBe('ran\n');
  expect(readFileSync(join(home, 'frontend'), 'utf8')).toBe('--plan\n--run card reader\n'.repeat(2));
  expect(readFileSync(join(home, 'install'), 'utf8')).toBe('install --frozen-lockfile\n'.repeat(2));
}, 30_000);

it.each(['linux', 'win32'] as const)('%s 在回执中明确说明前端快速验收不在本平台运行', async platform => {
  const plan = planLocalCiFrontend(home, platform);
  const result = await runLocalCiFrontend(plan, { root: home, logDirectory: home, env: {}, signal: new AbortController().signal });
  expect(result).toMatchObject({ outcome: 'skipped', note: `不在本平台运行（${platform}）` });
});

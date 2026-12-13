import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { afterEach, beforeEach, expect, it } from 'vitest';

let home: string;
const cleanups: (() => Promise<void>)[] = [];

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'local-ci-lock-'));
});

afterEach(async () => {
  await Promise.all(cleanups.splice(0).map(cleanup => cleanup()));
  rmSync(home, { recursive: true, force: true });
});

function repository(name: string): string {
  const root = join(home, name);
  const workflows = join(root, '.github', 'workflows');
  mkdirSync(workflows, { recursive: true });
  // 保留预检会选择的真实任务名，执行内容只向临时 HOME 写一个标记。
  writeFileSync(join(workflows, 'ci.yml'), [
    'jobs:',
    '  architecture:',
    '    runs-on: ubuntu-latest',
    '    steps:',
    '      - name: Lint code',
    '        run: echo ran >> "$HOME/jobs"',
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
    env: { ...process.env, HOME: home, USERPROFILE: home, TMPDIR: home },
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
    async expectExit(signal?: NodeJS.Signals) {
      await finished;
      expect(child.signalCode, errors).toBe(signal ?? null);
      expect(child.exitCode, errors).toBe(signal ? null : 0);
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

it.each(['--changed HEAD', '--workflow ci', '--job architecture', '--in-place', '--list'])('%s 不创建全量锁', async args => {
  const run = start(repository('partial'), 'run', ...args.split(' '));
  await run.expectExit();
  expect(existsSync(join(home, '.local', 'share', 'linnya', 'ci-local'))).toBe(false);
  expect(existsSync(join(home, 'jobs'))).toBe(!args.includes('--list'));
}, 15_000);

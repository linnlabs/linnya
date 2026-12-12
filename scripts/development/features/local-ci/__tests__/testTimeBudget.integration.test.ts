import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';

import { afterEach, expect, it } from 'vitest';

import {
  TEST_TIME_BUDGET_DIR_ENV,
  TEST_TIME_BUDGET_NOTICE_RATIO,
} from '../../../../test-runner/features/test-time-budget/definitions/testTimeBudget';
import { readLocalCiTestTimeBudget } from '../orchestration/readLocalCiTestTimeBudget';

const repositoryRoot = path.resolve(import.meta.dirname, '../../../../..');
const vitestEntry = path.join(path.dirname(createRequire(import.meta.url).resolve('vitest/package.json')), 'vitest.mjs');
const temporaryRoots: string[] = [];

afterEach(() => {
  for (const root of temporaryRoots.splice(0)) rmSync(root, { recursive: true, force: true });
});

/** 一个临时目录作 Vitest root，夹具放在根配置的发现范围（scripts/）内。 */
function createFixture(): { readonly root: string; readonly testFile: string } {
  const root = mkdtempSync(path.join(os.tmpdir(), 'linnya-test-time-budget-'));
  temporaryRoots.push(root);
  const testFile = path.join(root, 'scripts', 'budget.test.mjs');
  mkdirSync(path.dirname(testFile), { recursive: true });
  // 睡眠时长离各自的档位边界都留了 0.9 秒以上，负载下变慢也不会换档或超时。
  writeFileSync(testFile, [
    "import { it } from 'vitest';",
    'const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));',
    "it('fast', () => {});",
    "it('uses a quarter of the default limit', async () => { await sleep(1_400); });",
    "it('uses half of its explicit limit', async () => { await sleep(1_100); }, 2_000);",
    "it.skip('skipped', () => {});",
    '',
  ].join('\n'));
  return { root, testFile };
}

/** 用仓库真正的根配置起一次 Vitest，和本地 CI 里的测试步骤走同一条加载路径。 */
function runVitest(root: string, budgetDirectory: string | undefined): void {
  const env: NodeJS.ProcessEnv = { ...process.env };
  // 本测试自己在本地 CI 里跑时，外层已经设了这个变量；子进程要用本用例指定的值或不设。
  delete env[TEST_TIME_BUDGET_DIR_ENV];
  if (budgetDirectory) env[TEST_TIME_BUDGET_DIR_ENV] = budgetDirectory;
  const result = spawnSync(process.execPath, [
    vitestEntry, 'run', '--root', root, '--config', path.join(repositoryRoot, 'vitest.config.ts'),
  ], { env, encoding: 'utf8', timeout: 60_000 });
  expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(0);
}

it('本地 CI 设了目录时，记下耗时贴近上限的用例并分档；不设时测试运行完全不写记录', () => {
  const { root, testFile } = createFixture();
  const budgetDirectory = path.join(root, 'budget');

  runVitest(root, budgetDirectory);

  expect(readdirSync(budgetDirectory)).toHaveLength(1);
  const file = path.relative(repositoryRoot, testFile).split(path.sep).join('/');
  const summary = readLocalCiTestTimeBudget(budgetDirectory);
  expect(summary).toMatchObject({ vitestRuns: 1, checkedTests: 3, unreadableFiles: [] });
  // 显式写了 2 秒的用例按 2 秒算；没写的用例按配置默认的 5 秒算。
  expect(summary.high.map(entry => [entry.file, entry.name, entry.timeoutMs])).toEqual([
    [file, 'uses half of its explicit limit', 2_000],
  ]);
  expect(summary.notice.map(entry => [entry.file, entry.name, entry.timeoutMs])).toEqual([
    [file, 'uses a quarter of the default limit', 5_000],
  ]);
  expect(summary.high[0]!.ratio).toBeGreaterThanOrEqual(0.5);
  // 记下的是真实耗时：按提醒档门槛断言，不按 sleep 的毫秒数。定时器可能比请求的时长早约 1 ms 触发。
  expect(summary.notice[0]!.durationMs).toBeGreaterThanOrEqual(TEST_TIME_BUDGET_NOTICE_RATIO * 5_000);

  // 不设变量：报告器不挂上，什么都不写，只有上一轮那一个文件。
  runVitest(root, undefined);
  expect(readdirSync(budgetDirectory)).toHaveLength(1);
  expect(existsSync(path.join(root, 'scripts', 'budget'))).toBe(false);
}, 120_000);

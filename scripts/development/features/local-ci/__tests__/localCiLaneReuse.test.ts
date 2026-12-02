import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, expect, it } from 'vitest';
import type { LocalCiPlan, LocalCiStep } from '../definitions/localCiPlan';
import type { LocalCiLaneReuse, LocalCiToolchain } from '../definitions/localCiReuse';
import type { LocalCiSchedule } from '../definitions/localCiSchedule';
import { buildLocalCiLanes } from '../functions/buildLocalCiLanes';
import { localCiLaneInputKey, localCiLaneStepKeys, selectLocalCiLaneReuse, summarizeLocalCiLanes } from '../functions/localCiLaneReuse';
import { readLocalCiReuseSources } from '../orchestration/readLocalCiReuseSources';
import { runLocalCiPlan } from '../orchestration/runLocalCiPlan';

const directories: string[] = [];
afterEach(() => {
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true });
});

const TOOLCHAIN: LocalCiToolchain = { node: 'v24.0.0', platform: 'darwin', release: '25.0.0', arch: 'arm64' };
const SCHEDULE: LocalCiSchedule = {
  'wf.yml': {
    alpha: { install: 'build', verify: 'test' },
    beta: { install: 'build', verify: 'test' },
  },
};

function step(job: string, name: string, command: string): LocalCiStep {
  return { key: `wf/${job}/${name}`, workflow: 'wf.yml', job, jobLabel: `WF / ${job}`, name, matrix: {}, env: {}, command };
}

/** 两个任务各自先装依赖，再检查自己的标记文件；ran.txt 记下每一步真正执行的次数。 */
function twoJobPlan(): LocalCiPlan {
  return {
    skippedJobs: [],
    steps: [
      step('alpha', 'install', 'echo install >> ran.txt'),
      step('alpha', 'verify', 'echo alpha >> ran.txt; test -f alpha.ok'),
      step('beta', 'install', 'echo install >> ran.txt'),
      step('beta', 'verify', 'echo beta >> ran.txt; test -f beta.ok'),
    ],
  };
}

function laneInputs(plan: LocalCiPlan, tree: string) {
  return buildLocalCiLanes(plan, { testWorkers: 2, schedule: SCHEDULE }).map(lane => ({
    label: lane.label,
    inputKey: localCiLaneInputKey(plan, lane, { tree, toolchain: TOOLCHAIN }),
    stepKeys: localCiLaneStepKeys(plan, lane),
  }));
}

/** 跑一轮并像 ci:local 一样写出回执；返回结果与本轮的线回执。 */
async function runAndRecord(input: {
  readonly plan: LocalCiPlan;
  readonly root: string;
  readonly runs: string;
  readonly run: string;
  readonly tree: string;
  readonly clean: boolean;
  readonly reusedLanes: ReadonlyMap<string, LocalCiLaneReuse>;
}) {
  const lanes = laneInputs(input.plan, input.tree);
  const { results } = await runLocalCiPlan(input.plan, {
    root: input.root,
    logDirectory: path.join(input.runs, input.run),
    signal: new AbortController().signal,
    concurrency: 1,
    loadSensitiveConcurrency: 1,
    testWorkers: 2,
    schedule: SCHEDULE,
    reusedLanes: input.reusedLanes,
    onStart: () => {},
    onStep: () => {},
  });
  const laneReceipts = summarizeLocalCiLanes(lanes, results, input.reusedLanes);
  mkdirSync(path.join(input.runs, input.run), { recursive: true });
  writeFileSync(
    path.join(input.runs, input.run, 'summary.json'),
    JSON.stringify({ tree: input.tree, clean: input.clean, lanes: laneReceipts, results }),
  );
  return { results, laneReceipts, lanes };
}

it('同一份代码重跑时，上次整条通过的任务直接沿用结果，失败的任务带着自己的前置步骤重新执行', async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'local-ci-reuse-'));
  directories.push(root);
  const runs = path.join(root, 'ci-local');
  const plan = twoJobPlan();
  writeFileSync(path.join(root, 'alpha.ok'), '');

  // 第一轮：alpha 通过，beta 失败。
  const first = await runAndRecord({ plan, root, runs, run: '2026-12-02T01-00-00', tree: 'tree-1', clean: true, reusedLanes: new Map() });
  expect(first.laneReceipts.map(lane => [lane.label, lane.outcome])).toEqual([['WF / alpha', 'success'], ['WF / beta', 'failure']]);

  // 修好 beta 的环境（代码不变）后重跑：只有 beta 执行，装依赖由 beta 自己执行，不依赖被沿用的 alpha。
  writeFileSync(path.join(root, 'beta.ok'), '');
  writeFileSync(path.join(root, 'ran.txt'), '');
  const reused = selectLocalCiLaneReuse(first.lanes, readLocalCiReuseSources(runs, 'tree-1'));
  expect([...reused.keys()]).toEqual(['WF / alpha']);
  const second = await runAndRecord({ plan, root, runs, run: '2026-12-02T01-10-00', tree: 'tree-1', clean: true, reusedLanes: reused });
  expect(readFileSync(path.join(root, 'ran.txt'), 'utf8')).toBe('install\nbeta\n');
  expect(second.results.map(result => [result.name, result.outcome, result.reusedRun ?? null])).toEqual([
    ['install', 'success', '2026-12-02T01-00-00'],
    ['verify', 'success', '2026-12-02T01-00-00'],
    ['install', 'success', null],
    ['verify', 'success', null],
  ]);
  expect(second.results[0]!.durationMs).toBe(0);
  expect(second.laneReceipts).toEqual([
    expect.objectContaining({ label: 'WF / alpha', outcome: 'success', reusedFrom: '2026-12-02T01-00-00' }),
    expect.objectContaining({ label: 'WF / beta', outcome: 'success' }),
  ]);
  expect(second.laneReceipts[1]).not.toHaveProperty('reusedFrom');

  // 第三轮全部沿用最近一轮：两条线都不执行。
  writeFileSync(path.join(root, 'ran.txt'), '');
  const all = selectLocalCiLaneReuse(first.lanes, readLocalCiReuseSources(runs, 'tree-1'));
  expect([...all.values()].map(reuse => reuse.run)).toEqual(['2026-12-02T01-10-00', '2026-12-02T01-10-00']);
  await runAndRecord({ plan, root, runs, run: '2026-12-02T01-20-00', tree: 'tree-1', clean: true, reusedLanes: all });
  expect(readFileSync(path.join(root, 'ran.txt'), 'utf8')).toBe('');
});

it('代码、步骤定义或工具链不同，或来源不是干净检出时，不复用', async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'local-ci-reuse-'));
  directories.push(root);
  const runs = path.join(root, 'ci-local');
  const plan = twoJobPlan();
  writeFileSync(path.join(root, 'alpha.ok'), '');
  writeFileSync(path.join(root, 'beta.ok'), '');
  await runAndRecord({ plan, root, runs, run: '2026-12-02T02-00-00', tree: 'tree-1', clean: true, reusedLanes: new Map() });
  await runAndRecord({ plan, root, runs, run: '2026-12-02T02-10-00', tree: 'tree-2', clean: false, reusedLanes: new Map() });
  // 早于复用功能的回执没有逐线记录。
  mkdirSync(path.join(runs, '2026-12-02T02-20-00'));
  writeFileSync(path.join(runs, '2026-12-02T02-20-00', 'summary.json'), JSON.stringify({ tree: 'tree-1', clean: true, results: [] }));

  // 换了代码：tree-2 只有一份带工作副本改动的运行，不能作为来源。
  expect(readLocalCiReuseSources(runs, 'tree-2')).toEqual([]);
  expect(readLocalCiReuseSources(runs, 'tree-1').map(source => source.run)).toEqual(['2026-12-02T02-00-00']);

  // 同一份代码但步骤命令变了（例如 --test-workers 改了合并命令）：输入键不同。
  const changed: LocalCiPlan = { ...plan, steps: plan.steps.map(item => item.name === 'verify' && item.job === 'beta' ? { ...item, command: `${item.command} && true` } : item) };
  const reuse = selectLocalCiLaneReuse(laneInputs(changed, 'tree-1'), readLocalCiReuseSources(runs, 'tree-1'));
  expect([...reuse.keys()]).toEqual(['WF / alpha']);

  // 换了 Node 版本：全部重跑。
  const otherNode = buildLocalCiLanes(plan, { testWorkers: 2, schedule: SCHEDULE }).map(lane => ({
    label: lane.label,
    inputKey: localCiLaneInputKey(plan, lane, { tree: 'tree-1', toolchain: { ...TOOLCHAIN, node: 'v25.0.0' } }),
    stepKeys: localCiLaneStepKeys(plan, lane),
  }));
  expect(selectLocalCiLaneReuse(otherNode, readLocalCiReuseSources(runs, 'tree-1')).size).toBe(0);
});

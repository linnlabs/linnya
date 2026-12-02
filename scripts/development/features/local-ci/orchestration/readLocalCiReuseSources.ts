import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import type { StepOutcome } from '../definitions/localCiPlan';
import type { LocalCiLaneReceipt, LocalCiReuseSource } from '../definitions/localCiReuse';
import { LOCAL_CI_RUN_NAME_PATTERN } from '../definitions/localCiRetention';

const OUTCOMES: readonly StepOutcome[] = ['success', 'failure', 'skipped'];

function isOutcome(value: unknown): value is StepOutcome {
  return OUTCOMES.some(outcome => outcome === value);
}

function parseLane(value: unknown): LocalCiLaneReceipt[] {
  if (typeof value !== 'object' || value === null) return [];
  if (!('label' in value) || typeof value.label !== 'string') return [];
  if (!('inputKey' in value) || typeof value.inputKey !== 'string') return [];
  if (!('outcome' in value) || (value.outcome !== 'success' && value.outcome !== 'failure')) return [];
  return [{ label: value.label, inputKey: value.inputKey, outcome: value.outcome }];
}

function parseResult(value: unknown): [string, { readonly outcome: StepOutcome; readonly note?: string }][] {
  if (typeof value !== 'object' || value === null) return [];
  if (!('key' in value) || typeof value.key !== 'string') return [];
  if (!('outcome' in value) || !isOutcome(value.outcome)) return [];
  const note = 'note' in value && typeof value.note === 'string' ? value.note : undefined;
  return [[value.key, { outcome: value.outcome, ...(note === undefined ? {} : { note }) }]];
}

function readSource(run: string, file: string, tree: string): LocalCiReuseSource | null {
  // 正在运行或被强制结束的运行还没有回执。
  if (!existsSync(file)) return null;
  let summary: unknown;
  try {
    summary = JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    // 写到一半被打断的回执不完整，不能作为复用来源。
    return null;
  }
  if (typeof summary !== 'object' || summary === null) return null;
  // 原地运行和带工作副本改动的运行不是这份 tree 的干净结果。
  if (!('clean' in summary) || summary.clean !== true) return null;
  if (!('tree' in summary) || summary.tree !== tree) return null;
  // 早于复用功能的回执没有逐线输入键，不复用。
  const lanes: unknown = 'lanes' in summary ? summary.lanes : undefined;
  const results: unknown = 'results' in summary ? summary.results : undefined;
  if (!Array.isArray(lanes) || !Array.isArray(results)) return null;
  const laneItems: readonly unknown[] = lanes;
  const resultItems: readonly unknown[] = results;
  return { run, lanes: laneItems.flatMap(parseLane), results: new Map(resultItems.flatMap(parseResult)) };
}

/**
 * 读取本工作区同一 tree 的干净运行，新到旧排列，作为复用来源。只看本工作区：重跑几乎都发生在同一个
 * 工作目录，跨工作区查找没有实际收益。保留规则（最近 20 次与 7 天内通过的完整回执）决定能往回找多远。
 */
export function readLocalCiReuseSources(runsDirectory: string, tree: string): readonly LocalCiReuseSource[] {
  if (!existsSync(runsDirectory)) return [];
  return readdirSync(runsDirectory, { withFileTypes: true })
    .filter(entry => entry.isDirectory() && LOCAL_CI_RUN_NAME_PATTERN.test(entry.name))
    .map(entry => entry.name)
    .sort()
    .reverse()
    .flatMap(run => readSource(run, path.join(runsDirectory, run, 'summary.json'), tree) ?? []);
}

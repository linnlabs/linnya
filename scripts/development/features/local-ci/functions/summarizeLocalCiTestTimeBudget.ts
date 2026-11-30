import { isRecord } from '@linnya/foundation';

import {
  TEST_TIME_BUDGET_FILE_VERSION,
  TEST_TIME_BUDGET_HIGH_RATIO,
  TEST_TIME_BUDGET_NOTICE_RATIO,
  type TestTimeBudgetFile,
  type TestTimeBudgetRecord,
} from '../../../../test-runner/features/test-time-budget/definitions/testTimeBudget';
import {
  LOCAL_CI_TEST_TIME_BUDGET_NOTICE_PRINT_LIMIT,
  type LocalCiTestTimeBudgetEntry,
  type LocalCiTestTimeBudgetSummary,
} from '../definitions/localCiTestTimeBudget';
import type { LocalCiLoadSummary } from '../definitions/localCiHistory';

export interface LocalCiTestTimeBudgetSource {
  /** 记录文件名，只用于列出读不出的文件。 */
  readonly name: string;
  readonly content: string;
}

function isPositiveNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

function readRecord(value: unknown): TestTimeBudgetRecord | null {
  if (!isRecord(value)) return null;
  const { file, name, durationMs, timeoutMs } = value;
  if (typeof file !== 'string' || typeof name !== 'string') return null;
  if (typeof durationMs !== 'number' || !Number.isFinite(durationMs) || !isPositiveNumber(timeoutMs)) return null;
  return { file, name, durationMs, timeoutMs };
}

/** 整个文件按格式读出，任何一项不合格就算读不出，不挑着用。 */
function readBudgetFile(content: string): TestTimeBudgetFile | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch {
    return null;
  }
  if (!isRecord(parsed) || parsed.v !== TEST_TIME_BUDGET_FILE_VERSION) return null;
  if (typeof parsed.checkedTests !== 'number' || !Array.isArray(parsed.records)) return null;
  const records = parsed.records.map(readRecord);
  if (records.some(record => record === null)) return null;
  return {
    v: TEST_TIME_BUDGET_FILE_VERSION,
    checkedTests: parsed.checkedTests,
    records: records.filter((record): record is TestTimeBudgetRecord => record !== null),
  };
}

/**
 * 把本轮各次 Vitest 运行写下的记录汇成两档：高风险（≥50%）与注意（25%–50%），各按比例从高到低。
 * 同一条用例在多次运行里出现时只留比例最高的一次；只作提示，不参与本轮通过判定。
 */
export function summarizeLocalCiTestTimeBudget(
  sources: readonly LocalCiTestTimeBudgetSource[],
): LocalCiTestTimeBudgetSummary {
  const byTest = new Map<string, LocalCiTestTimeBudgetEntry>();
  const unreadableFiles: string[] = [];
  let vitestRuns = 0;
  let checkedTests = 0;
  for (const source of sources) {
    const file = readBudgetFile(source.content);
    if (!file) {
      unreadableFiles.push(source.name);
      continue;
    }
    vitestRuns += 1;
    checkedTests += file.checkedTests;
    for (const record of file.records) {
      const entry = { ...record, ratio: record.durationMs / record.timeoutMs };
      const key = `${record.file}\u0000${record.name}`;
      const existing = byTest.get(key);
      if (!existing || existing.ratio < entry.ratio) byTest.set(key, entry);
    }
  }
  const entries = [...byTest.values()].sort((left, right) => right.ratio - left.ratio);
  return {
    noticeRatio: TEST_TIME_BUDGET_NOTICE_RATIO,
    highRatio: TEST_TIME_BUDGET_HIGH_RATIO,
    vitestRuns,
    checkedTests,
    high: entries.filter(entry => entry.ratio >= TEST_TIME_BUDGET_HIGH_RATIO),
    notice: entries.filter(entry => entry.ratio >= TEST_TIME_BUDGET_NOTICE_RATIO && entry.ratio < TEST_TIME_BUDGET_HIGH_RATIO),
    unreadableFiles: unreadableFiles.sort(),
  };
}

function percent(ratio: number): string {
  return `${Math.round(ratio * 100)}%`;
}

function formatEntry(entry: LocalCiTestTimeBudgetEntry): string {
  return `${percent(entry.ratio).padStart(5)}  ${entry.durationMs}ms / ${entry.timeoutMs}ms  ${entry.file} › ${entry.name}`;
}

/** 终端汇总里的几行。没有 Vitest 运行（例如只跑了不含测试的任务）时不输出。 */
export function formatLocalCiTestTimeBudget(
  summary: LocalCiTestTimeBudgetSummary,
  load: LocalCiLoadSummary,
): string[] {
  const unreadable = summary.unreadableFiles.length
    ? [`  另有 ${summary.unreadableFiles.length} 个记录文件读不出（运行可能被强制结束）`]
    : [];
  if (summary.vitestRuns === 0) return unreadable.length ? ['用例耗时预算：', ...unreadable] : [];
  // 负载高时所有用例都会变慢，比例跟着偏高；把这轮负载写在旁边，读的人自己判断。
  const header = `用例耗时预算：${summary.vitestRuns} 次 Vitest 运行、${summary.checkedTests} 条用例`
    + `（本轮负载均值 ${load.mean} / ${load.cores} 核）`;
  if (summary.high.length === 0 && summary.notice.length === 0) {
    return [`${header}，没有用例达到超时上限的 ${percent(summary.noticeRatio)}`, ...unreadable];
  }
  const lines = [
    `${header}。GitHub 测试机约比本机慢 4–5 倍，下面的用例在那边可能超时（只提示，不影响结果）：`,
  ];
  if (summary.high.length) {
    lines.push(`  高风险（≥${percent(summary.highRatio)}）`, ...summary.high.map(entry => `  ${formatEntry(entry)}`));
  }
  if (summary.notice.length) {
    const shown = summary.notice.slice(0, LOCAL_CI_TEST_TIME_BUDGET_NOTICE_PRINT_LIMIT);
    lines.push(
      `  注意（${percent(summary.noticeRatio)}–${percent(summary.highRatio)}）`,
      ...shown.map(entry => `  ${formatEntry(entry)}`),
    );
    const rest = summary.notice.length - shown.length;
    if (rest > 0) lines.push(`    另有 ${rest} 条见 summary.json 的 testTimeBudget`);
  }
  lines.push(...unreadable);
  return lines;
}

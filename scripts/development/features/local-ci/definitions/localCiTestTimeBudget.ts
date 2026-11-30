/** Vitest 报告器写记录的目录，放在本轮运行目录下。 */
export const LOCAL_CI_TEST_TIME_BUDGET_DIRECTORY = 'test-time-budget';

/** 终端里“注意”一档最多列几条，其余只在回执里。高风险一档全部列出。 */
export const LOCAL_CI_TEST_TIME_BUDGET_NOTICE_PRINT_LIMIT = 10;

export interface LocalCiTestTimeBudgetEntry {
  readonly file: string;
  readonly name: string;
  readonly durationMs: number;
  readonly timeoutMs: number;
  /** 耗时 / 上限。 */
  readonly ratio: number;
}

/**
 * 回执里的 `testTimeBudget`：耗时贴近超时上限的用例，只作提示，不参与通过判定。
 * 同一条用例出现在多次 Vitest 运行里（例如隔离重跑）时只留比例最高的一次。
 */
export interface LocalCiTestTimeBudgetSummary {
  readonly noticeRatio: number;
  readonly highRatio: number;
  /** 写了记录文件的 Vitest 运行次数；为 0 说明这轮没有 Vitest 运行，或报告器没有挂上。 */
  readonly vitestRuns: number;
  readonly checkedTests: number;
  readonly high: readonly LocalCiTestTimeBudgetEntry[];
  readonly notice: readonly LocalCiTestTimeBudgetEntry[];
  /** 读不出的记录文件（运行被强制结束时可能写了一半），列出文件名，不猜内容。 */
  readonly unreadableFiles: readonly string[];
}

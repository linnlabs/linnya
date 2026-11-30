/**
 * 用例耗时预算：记下耗时贴近自己超时上限的用例，推送前就能看到哪些会在慢的 CI 机器上偶发超时。
 *
 * 本地 CI 给每一步设置这个环境变量（一个目录）；根 Vitest 配置看到它才挂上报告器，
 * 平时开发和 GitHub 上都保持默认报告器，行为不变。
 */
export const TEST_TIME_BUDGET_DIR_ENV = 'LINNYA_TEST_TIME_BUDGET_DIR';

/**
 * 达到上限的这个比例就记下并提示。GitHub macOS 测试分片（2 个 worker）比本机慢 4–5 倍，
 * 本机已用掉 1/4 的用例到那边就贴着上限：2026-11-30 两条在 GitHub 超时的用例，本地 CI 负载下分别是 22% 与 31%。
 */
export const TEST_TIME_BUDGET_NOTICE_RATIO = 0.25;

/** 达到这个比例标为高风险：本机就用掉一半，GitHub 上几乎必然超时。 */
export const TEST_TIME_BUDGET_HIGH_RATIO = 0.5;

/** 记录文件格式的版本；改字段含义时加一，读取方按版本拒绝不认识的文件。 */
export const TEST_TIME_BUDGET_FILE_VERSION = 1;

export interface TestTimeBudgetRecord {
  /** 测试文件，相对仓库根，分隔符统一为 `/`。 */
  readonly file: string;
  /** Vitest 的完整用例名（含 describe 层级）。 */
  readonly name: string;
  readonly durationMs: number;
  /** 这条用例生效的超时上限：显式写的，或配置里的默认值。 */
  readonly timeoutMs: number;
}

/** 每个 Vitest 进程结束时写一个文件。即使没有用例贴近上限也写，读取方据此知道检查确实跑过。 */
export interface TestTimeBudgetFile {
  readonly v: typeof TEST_TIME_BUDGET_FILE_VERSION;
  /** 这次运行里有耗时数据的用例数（跳过的不算）。 */
  readonly checkedTests: number;
  readonly records: readonly TestTimeBudgetRecord[];
}

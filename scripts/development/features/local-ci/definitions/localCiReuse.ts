import type { StepOutcome } from './localCiPlan';

/**
 * 相同输入不重跑：一条执行线（一个 GitHub 任务）在完全相同的输入上通过过，下一轮直接复用它的结果。
 *
 * 输入 = 被测代码的 tree（整个仓库的内容）+ 这条线的步骤定义（命令、环境、条件、合并方式）+ 工具链。
 * 复用的单位是整条执行线而不是单个步骤：本地所有任务共用一份检出，后面的步骤依赖前面步骤留在检出里的
 * 依赖与构建产物；GitHub 上每个任务都在新机器上自带全部前置步骤，所以整条线要么全跑、要么全复用，
 * 正在执行的线不会缺前置产物。
 *
 * 门禁含义随之变成“每一步都在这份代码上通过过”，不再要求在同一轮里通过。GitHub 推送后的完整矩阵不复用，
 * 仍是最终兜底；`--no-reuse` 跑一轮不复用的全量。
 */
export const LOCAL_CI_REUSE_KEY_VERSION = 1;

/** 同一份代码在不同 Node、系统版本或架构上的结果不能互相顶替。 */
export interface LocalCiToolchain {
  readonly node: string;
  readonly platform: string;
  readonly release: string;
  readonly arch: string;
}

/** 回执里每条执行线的输入键与结果，后续运行按输入键查找可复用的线。 */
export interface LocalCiLaneReceipt {
  readonly label: string;
  readonly inputKey: string;
  /** 线里每一步都有结果、且没有失败时为 success。 */
  readonly outcome: 'success' | 'failure';
  /** 这条线本轮直接复用了哪次运行的结果（运行目录名）；本轮实际执行时省略。 */
  readonly reusedFrom?: string;
}

/** 可作为复用来源的一次运行：只收干净检出（不含工作副本改动、不是原地运行）。 */
export interface LocalCiReuseSource {
  /** 运行目录名（UTC 开始时间），越新越靠前。 */
  readonly run: string;
  readonly lanes: readonly LocalCiLaneReceipt[];
  /** 按计划步骤 key 记录的结果。 */
  readonly results: ReadonlyMap<string, { readonly outcome: StepOutcome; readonly note?: string }>;
}

/** 选中的复用：来源运行与这条线每一步在来源里的结果。 */
export interface LocalCiLaneReuse {
  readonly run: string;
  readonly results: ReadonlyMap<string, { readonly outcome: StepOutcome; readonly note?: string }>;
}

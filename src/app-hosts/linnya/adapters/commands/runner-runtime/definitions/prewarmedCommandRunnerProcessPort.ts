import type { CommandRunnerProcessPort } from '../../../../../../domains/commands';

export const DEFAULT_COMMAND_RUNNER_PREWARM_IDLE_TIMEOUT_MS = 120_000;
export const DEFAULT_COMMAND_RUNNER_PREWARM_STARTUP_TIMEOUT_MS = 10_000;
export const DEFAULT_COMMAND_RUNNER_PREWARM_RETIREMENT_GRACE_MS = 250;
export const DEFAULT_COMMAND_RUNNER_PREWARM_RETIREMENT_CLOSE_DEADLINE_MS = 1_000;
export const DEFAULT_COMMAND_RUNNER_PREWARM_MAX_IDLE_DIAGNOSTIC_BYTES = 4_096;

export type CommandRunnerPrewarmRefillTiming = 'on_claim' | 'on_first_frame' | 'on_terminal';

export type CommandRunnerPrewarmSlotState = 'empty' | 'booting' | 'ready' | 'disposed';

export interface PrewarmedCommandRunnerOptions {
  /** 空白载体就绪后未被领取的最大空闲时长（毫秒）；超时即退役，不自动补位。 */
  readonly idleTimeoutMs?: number;
  /** 空白载体从 fork 到收到内部 ready 帧的启动期限（毫秒）；超时即退役。 */
  readonly startupTimeoutMs?: number;
  /** 领取后何时异步补位下一个空白载体；默认 `on_claim`。 */
  readonly refillTiming?: CommandRunnerPrewarmRefillTiming;
  /** 退役时发出 disconnect 后升级到 kill 的宽限时间（毫秒）。 */
  readonly retirementGraceMs?: number;
  /** 退役等待真实 close 的总期限（毫秒），防止失联或测试替身永久阻塞关机。 */
  readonly retirementCloseDeadlineMs?: number;
  /** 可选旁路观察：接收空白载体未领取期间排空的 stderr 片段；不得透传给后续命令。 */
  readonly onSpareDiagnostic?: (bytes: Uint8Array) => void;
}

export interface CommandRunnerPrewarmMetricsSnapshot {
  /** 命中已就绪（已收到内部 ready 帧）的空白载体次数。 */
  readonly warmHits: number;
  /** 命中仍在启动中（尚未收到 ready 帧）的空白载体次数。 */
  readonly bootingHits: number;
  /** 槽位为空或备用载体在 send 前已死亡、回退现场冷 fork 的次数。 */
  readonly misses: number;
  /** 未被领取即退役的备用载体总数（含启动超时、空闲超时、未领取死亡与关机清理）。 */
  readonly retiredUnused: number;
  readonly retiredStartupTimeout: number;
  readonly retiredIdleTimeout: number;
  readonly retiredUnclaimedDeath: number;
  readonly retiredOnDispose: number;
  /** 通过 warmUp() 主动触发拉起空白载体的次数。 */
  readonly warmUpTriggers: number;
  readonly slotState: CommandRunnerPrewarmSlotState;
}

export interface PrewarmedCommandRunnerProcessPort extends CommandRunnerProcessPort {
  /**
   * 轻量预热触发器（如模型开始流式输出 shell 工具调用时调用）。
   * 幂等、不抛错；若槽位已非空或已 dispose 则无操作。
   */
  warmUp(): void;
  /** 返回当前预热池只读统计快照。 */
  readMetrics(): CommandRunnerPrewarmMetricsSnapshot;
  /** 禁止继续补位、退役全部备用载体并等待其退出。 */
  dispose(): Promise<void>;
}

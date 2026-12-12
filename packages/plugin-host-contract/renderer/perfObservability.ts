/**
 * Host 与插件共用的 Renderer 性能观测与预算纯类型合同。
 *
 * 约定：
 * - 仅在开发态与探针模式启用采集；正式版零常驻采集、不挂载全局收集口。
 * - 不承担任务调度、动效降级或远程上报；预算只供观测对照与探针回归判定。
 * - `performance.mark` / `performance.measure` 统一命名：`linnya:<owner>:<step>`，
 *   Host 域使用小写短横线名（如 `startup`、`surface-prep`、`conversation`），
 *   插件统一使用 `plugin.<pluginId>`（如 `plugin.canvas`、`plugin.slides`）。
 */

export type PerfMetricValue = string | number | boolean | null;

export type PerfBudgetMetric = 'duration-ms' | 'frame-max-ms' | 'startup-ms';

export type PerfBudgetStatistic = 'max' | 'p95' | 'median';

export interface PerfBudgetEntry {
  /** 在同一 owner 内唯一的稳定预算标识（如 `canvas.first-open`）。 */
  readonly id: string;
  /** 归属者：Host 域名（如 `startup`）或插件归属名（`plugin.<pluginId>`）。 */
  readonly owner: string;
  /** 对应的步骤名，与 `performance.mark/measure` 的 `<step>` 段一致。 */
  readonly step: string;
  /** 可选子类别过滤（与 `PerfSample.kind` 一致）。 */
  readonly kind?: string;
  /** 指标口径。 */
  readonly metric: PerfBudgetMetric;
  /** 聚合统计口径。 */
  readonly statistic: PerfBudgetStatistic;
  /** 上限阈值（毫秒）。 */
  readonly limitMs: number;
  /** 一句话说明该预算守住的用户可感体验。 */
  readonly description: string;
}

export interface PerfSampleInput {
  readonly owner: string;
  readonly step: string;
  readonly kind?: string;
  readonly timestampMs?: number;
  readonly durationMs?: number;
  readonly details?: Readonly<Record<string, PerfMetricValue>>;
}

export interface PerfSample {
  readonly owner: string;
  readonly step: string;
  readonly kind?: string;
  readonly timestampMs: number;
  readonly durationMs?: number;
  readonly details?: Readonly<Record<string, PerfMetricValue>>;
}

export interface PerfSampleFilter {
  readonly owner?: string;
  readonly kind?: string;
  readonly step?: string;
}

export interface PerfPhaseSummary {
  readonly owner: string;
  readonly step: string;
  readonly kind?: string;
  readonly count: number;
  readonly totalDurationMs: number;
  readonly avgDurationMs: number;
  readonly maxDurationMs: number;
  readonly lastDurationMs: number | null;
  readonly lastTimestampMs: number;
  readonly lastDetails?: Readonly<Record<string, PerfMetricValue>>;
}

export type PerfBudgetEvaluationStatus = 'pass' | 'fail' | 'no-data';

export interface PerfBudgetEvaluation {
  readonly budget: PerfBudgetEntry;
  readonly sampleCount: number;
  readonly medianMs: number | null;
  readonly p95Ms: number | null;
  readonly maxMs: number | null;
  readonly lastMs: number | null;
  readonly observedMs: number | null;
  readonly status: PerfBudgetEvaluationStatus;
}

export interface PerfSpanOptions {
  readonly kind?: string;
  readonly details?: Readonly<Record<string, PerfMetricValue>>;
}

export interface PerfSpanHandle {
  readonly markStart: string | null;
  end(details?: Readonly<Record<string, PerfMetricValue>>): number | null;
  cancel(): void;
}

export interface PerfCollectorSnapshot {
  readonly enabled: boolean;
  readonly capturedAtMs: number;
  readonly sampleCount: number;
  readonly owners: readonly string[];
  readonly budgets: readonly PerfBudgetEntry[];
  readonly evaluations: readonly PerfBudgetEvaluation[];
  readonly samples: readonly PerfSample[];
}

export interface RendererPerfCollectorApi {
  isEnabled(): boolean;
  getSamples(filter?: PerfSampleFilter): readonly PerfSample[];
  getLastSample(filter?: PerfSampleFilter): PerfSample | null;
  getRecentSummary(limit?: number, filter?: PerfSampleFilter): readonly PerfSample[];
  getPhaseSummary(filter?: Pick<PerfSampleFilter, 'owner' | 'kind'>): readonly PerfPhaseSummary[];
  getBudgets(owner?: string): readonly PerfBudgetEntry[];
  evaluateBudgets(filter?: Pick<PerfSampleFilter, 'owner'>): readonly PerfBudgetEvaluation[];
  getSnapshot(): PerfCollectorSnapshot;
  clear(owner?: string): void;
}

export interface PluginPerfSampleInput {
  readonly step: string;
  readonly kind?: string;
  readonly timestampMs?: number;
  readonly durationMs?: number;
  readonly details?: Readonly<Record<string, PerfMetricValue>>;
}

/** 宿主通过 `@plugin/renderer/perfObservability` 注入的窄端口；插件不得触及全局收集器内部状态。 */
export interface RendererPerfObservabilityPort {
  isEnabled(): boolean;
  recordPluginSample(pluginId: string, sample: PluginPerfSampleInput): void;
  markPlugin(pluginId: string, step: string): string | null;
  measurePlugin(
    pluginId: string,
    step: string,
    startMark: string,
    endMark?: string,
    options?: PerfSpanOptions,
  ): number | null;
  startPluginSpan(pluginId: string, step: string, options?: PerfSpanOptions): PerfSpanHandle;
}

export declare function registerRendererPerfObservabilityPort(port: RendererPerfObservabilityPort): void;
export declare function isRendererPerfObservabilityEnabled(): boolean;
export declare function recordPluginPerfSample(pluginId: string, sample: PluginPerfSampleInput): void;
export declare function markPluginPerf(pluginId: string, step: string): string | null;
export declare function measurePluginPerf(
  pluginId: string,
  step: string,
  startMark: string,
  endMark?: string,
  options?: PerfSpanOptions,
): number | null;
export declare function startPluginPerfSpan(
  pluginId: string,
  step: string,
  options?: PerfSpanOptions,
): PerfSpanHandle;

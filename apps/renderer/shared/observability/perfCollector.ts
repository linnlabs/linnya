import type {
  PerfBudgetEntry,
  PerfBudgetEvaluation,
  PerfCollectorSnapshot,
  PerfMetricValue,
  PerfPhaseSummary,
  PerfSample,
  PerfSampleFilter,
  PerfSampleInput,
  PerfSpanHandle,
  PerfSpanOptions,
  PluginPerfSampleInput,
  RendererPerfCollectorApi,
  RendererPerfObservabilityPort,
} from '@linnya/plugin-host-contract/renderer/perfObservability';
import {
  formatPerfMarkName,
  formatPluginPerfOwner,
  isValidPerfOwner,
  isValidPerfStep,
} from './perfNaming';

declare global {
  interface Window {
    __LINNYA_PERF__?: RendererPerfCollectorApi;
  }
}

export const PERF_SAMPLE_HISTORY_LIMIT = 2000;

const NOOP_SPAN: PerfSpanHandle = Object.freeze({
  markStart: null,
  end: () => null,
  cancel: () => undefined,
});

interface PerfCollectorRuntimeOptions {
  readonly isEnabled: () => boolean;
  readonly nowMs?: () => number;
  readonly performanceApi?: Pick<Performance, 'mark' | 'measure' | 'clearMarks' | 'clearMeasures'> | null;
  readonly maxSamples?: number;
  readonly onInstallGlobal?: (api: RendererPerfCollectorApi) => void;
}

export interface PerfCollectorInstance {
  readonly api: RendererPerfCollectorApi;
  isEnabled(): boolean;
  installGlobal(): void;
  recordSample(input: PerfSampleInput): PerfSample | null;
  mark(owner: string, step: string): string | null;
  measure(
    owner: string,
    step: string,
    startMark: string,
    endMark?: string,
    options?: PerfSpanOptions,
  ): number | null;
  startSpan(owner: string, step: string, options?: PerfSpanOptions): PerfSpanHandle;
  registerBudgets(owner: string, budgets: readonly PerfBudgetEntry[]): void;
  unregisterBudgets(owner: string): void;
  resetForTest(): void;
}

let enabledOverrideForTest: boolean | null = null;

export function resolvePerfObservabilityEnabled(env: {
  readonly isDev: boolean;
  readonly probeFlag: boolean;
}): boolean {
  return env.isDev || env.probeFlag;
}

function readWindowProbePerfFlag(): boolean {
  if (typeof window === 'undefined') return false;
  return window.electronAPI?.perfObservabilityEnabled === true;
}

export function isPerfObservabilityEnabled(): boolean {
  if (enabledOverrideForTest !== null) return enabledOverrideForTest;
  return resolvePerfObservabilityEnabled({
    isDev: import.meta.env.DEV === true,
    probeFlag: readWindowProbePerfFlag(),
  });
}

export function setPerfObservabilityEnabledOverrideForTest(value: boolean | null): void {
  enabledOverrideForTest = value;
  if (value === false && typeof window !== 'undefined' && window.__LINNYA_PERF__) {
    delete window.__LINNYA_PERF__;
  }
}

export function readPerfNowMs(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

function readDefaultPerformanceApi(): Pick<Performance, 'mark' | 'measure' | 'clearMarks' | 'clearMeasures'> | null {
  if (typeof performance === 'undefined') return null;
  if (typeof performance.mark !== 'function' || typeof performance.measure !== 'function') return null;
  return performance;
}

function assertValidBudget(expectedOwner: string, budget: PerfBudgetEntry): void {
  if (!budget.id.trim() || budget.id !== budget.id.trim()) {
    throw new Error(`[perfObservability] 预算 id 非法: ${budget.id}`);
  }
  if (!isValidPerfOwner(budget.owner) || budget.owner !== expectedOwner) {
    throw new Error(
      `[perfObservability] 预算 ${budget.id} 的 owner (${budget.owner}) 与注册归属 (${expectedOwner}) 不一致`,
    );
  }
  if (!isValidPerfStep(budget.step)) {
    throw new Error(`[perfObservability] 预算 ${budget.id} 的 step 非法: ${budget.step}`);
  }
  if (!Number.isFinite(budget.limitMs) || budget.limitMs <= 0) {
    throw new Error(`[perfObservability] 预算 ${budget.id} 的 limitMs 必须为正数: ${budget.limitMs}`);
  }
  if (!budget.description.trim()) {
    throw new Error(`[perfObservability] 预算 ${budget.id} 缺少说明`);
  }
}

function matchesSampleFilter(sample: PerfSample, filter?: PerfSampleFilter): boolean {
  if (!filter) return true;
  if (filter.owner !== undefined && sample.owner !== filter.owner) return false;
  if (filter.kind !== undefined && sample.kind !== filter.kind) return false;
  if (filter.step !== undefined && sample.step !== filter.step) return false;
  return true;
}

function computeMedian(sorted: readonly number[]): number | null {
  if (sorted.length === 0) return null;
  const middle = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[middle] ?? null;
  const left = sorted[middle - 1];
  const right = sorted[middle];
  return left !== undefined && right !== undefined ? (left + right) / 2 : null;
}

function computeNearestRankPercentile(sorted: readonly number[], percentile: number): number | null {
  if (sorted.length === 0) return null;
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil(sorted.length * percentile) - 1));
  return sorted[index] ?? null;
}

function summarizePhases(samples: readonly PerfSample[]): PerfPhaseSummary[] {
  const byKey = new Map<string, {
    owner: string;
    step: string;
    kind?: string;
    count: number;
    totalDurationMs: number;
    maxDurationMs: number;
    lastDurationMs: number | null;
    lastTimestampMs: number;
    lastDetails?: Readonly<Record<string, PerfMetricValue>>;
  }>();

  for (const sample of samples) {
    const key = `${sample.owner}\u0000${sample.kind ?? ''}\u0000${sample.step}`;
    const duration = typeof sample.durationMs === 'number' && Number.isFinite(sample.durationMs)
      ? sample.durationMs
      : 0;
    const hasDuration = typeof sample.durationMs === 'number' && Number.isFinite(sample.durationMs);
    const existing = byKey.get(key);

    if (!existing) {
      byKey.set(key, {
        owner: sample.owner,
        step: sample.step,
        ...(sample.kind !== undefined ? { kind: sample.kind } : {}),
        count: 1,
        totalDurationMs: duration,
        maxDurationMs: duration,
        lastDurationMs: hasDuration ? duration : null,
        lastTimestampMs: sample.timestampMs,
        ...(sample.details !== undefined ? { lastDetails: sample.details } : {}),
      });
      continue;
    }

    existing.count += 1;
    existing.totalDurationMs += duration;
    existing.maxDurationMs = Math.max(existing.maxDurationMs, duration);
    existing.lastDurationMs = hasDuration ? duration : null;
    existing.lastTimestampMs = sample.timestampMs;
    if (sample.details !== undefined) existing.lastDetails = sample.details;
  }

  return [...byKey.values()]
    .map((entry): PerfPhaseSummary => ({
      owner: entry.owner,
      step: entry.step,
      ...(entry.kind !== undefined ? { kind: entry.kind } : {}),
      count: entry.count,
      totalDurationMs: entry.totalDurationMs,
      avgDurationMs: entry.totalDurationMs / entry.count,
      maxDurationMs: entry.maxDurationMs,
      lastDurationMs: entry.lastDurationMs,
      lastTimestampMs: entry.lastTimestampMs,
      ...(entry.lastDetails !== undefined ? { lastDetails: entry.lastDetails } : {}),
    }))
    .sort((left, right) => right.totalDurationMs - left.totalDurationMs);
}

function evaluateSingleBudget(
  budget: PerfBudgetEntry,
  samples: readonly PerfSample[],
): PerfBudgetEvaluation {
  const matched = samples.filter((sample) => (
    sample.owner === budget.owner
    && sample.step === budget.step
    && (budget.kind === undefined || sample.kind === budget.kind)
    && typeof sample.durationMs === 'number'
    && Number.isFinite(sample.durationMs)
  ));
  const durations = matched.map((sample) => sample.durationMs as number);
  if (durations.length === 0) {
    return {
      budget,
      sampleCount: 0,
      medianMs: null,
      p95Ms: null,
      maxMs: null,
      lastMs: null,
      observedMs: null,
      status: 'no-data',
    };
  }

  const sorted = [...durations].sort((left, right) => left - right);
  const medianMs = computeMedian(sorted);
  const p95Ms = computeNearestRankPercentile(sorted, 0.95);
  const maxMs = sorted[sorted.length - 1] ?? null;
  const lastMs = durations[durations.length - 1] ?? null;
  const observedMs = budget.statistic === 'median'
    ? medianMs
    : budget.statistic === 'p95'
      ? p95Ms
      : maxMs;

  return {
    budget,
    sampleCount: durations.length,
    medianMs,
    p95Ms,
    maxMs,
    lastMs,
    observedMs,
    status: observedMs !== null && observedMs <= budget.limitMs ? 'pass' : 'fail',
  };
}

export function createPerfCollector(options: PerfCollectorRuntimeOptions): PerfCollectorInstance {
  const history: PerfSample[] = [];
  const budgetsByOwner = new Map<string, readonly PerfBudgetEntry[]>();
  const maxSamples = Math.max(1, options.maxSamples ?? PERF_SAMPLE_HISTORY_LIMIT);
  const nowMs = options.nowMs ?? readPerfNowMs;
  let spanSequence = 0;

  const getPerformanceApi = () => (
    options.performanceApi !== undefined ? options.performanceApi : readDefaultPerformanceApi()
  );

  const listBudgets = (owner?: string): PerfBudgetEntry[] => {
    if (owner !== undefined) {
      return [...(budgetsByOwner.get(owner) ?? [])];
    }
    return [...budgetsByOwner.keys()]
      .sort((left, right) => left.localeCompare(right))
      .flatMap((key) => budgetsByOwner.get(key) ?? []);
  };

  const api: RendererPerfCollectorApi = {
    isEnabled: () => options.isEnabled(),
    getSamples: (filter) => history.filter((sample) => matchesSampleFilter(sample, filter)),
    getLastSample: (filter) => {
      for (let index = history.length - 1; index >= 0; index -= 1) {
        const sample = history[index];
        if (sample && matchesSampleFilter(sample, filter)) return sample;
      }
      return null;
    },
    getRecentSummary: (limit = 30, filter) => {
      const normalizedLimit = Math.max(1, Math.floor(limit));
      const matched = filter
        ? history.filter((sample) => matchesSampleFilter(sample, filter))
        : history;
      return matched.slice(-normalizedLimit);
    },
    getPhaseSummary: (filter) => {
      const matched = filter
        ? history.filter((sample) => matchesSampleFilter(sample, filter))
        : history;
      return summarizePhases(matched);
    },
    getBudgets: (owner) => listBudgets(owner),
    evaluateBudgets: (filter) => (
      listBudgets(filter?.owner).map((budget) => evaluateSingleBudget(budget, history))
    ),
    getSnapshot: (): PerfCollectorSnapshot => {
      const owners = new Set<string>(budgetsByOwner.keys());
      for (const sample of history) owners.add(sample.owner);
      const budgets = listBudgets();
      return {
        enabled: options.isEnabled(),
        capturedAtMs: nowMs(),
        sampleCount: history.length,
        owners: [...owners].sort((left, right) => left.localeCompare(right)),
        budgets,
        evaluations: budgets.map((budget) => evaluateSingleBudget(budget, history)),
        samples: [...history],
      };
    },
    clear: (owner) => {
      if (owner === undefined) {
        history.length = 0;
        return;
      }
      let writeIndex = 0;
      for (let readIndex = 0; readIndex < history.length; readIndex += 1) {
        const sample = history[readIndex];
        if (sample && sample.owner !== owner) {
          history[writeIndex] = sample;
          writeIndex += 1;
        }
      }
      history.length = writeIndex;
    },
  };

  const installGlobal = (): void => {
    if (!options.isEnabled()) return;
    options.onInstallGlobal?.(api);
  };

  const recordSample = (input: PerfSampleInput): PerfSample | null => {
    if (!options.isEnabled()) return null;
    if (!isValidPerfOwner(input.owner)) {
      throw new Error(`[perfObservability] 非法性能 owner: ${input.owner}`);
    }
    if (!isValidPerfStep(input.step)) {
      throw new Error(`[perfObservability] 非法性能 step: ${input.step}`);
    }
    const sample: PerfSample = {
      owner: input.owner,
      step: input.step,
      ...(input.kind !== undefined ? { kind: input.kind } : {}),
      timestampMs: input.timestampMs ?? nowMs(),
      ...(input.durationMs !== undefined ? { durationMs: input.durationMs } : {}),
      ...(input.details !== undefined ? { details: { ...input.details } } : {}),
    };
    history.push(sample);
    if (history.length > maxSamples) {
      history.splice(0, history.length - maxSamples);
    }
    installGlobal();
    return sample;
  };

  const mark = (owner: string, step: string): string | null => {
    if (!options.isEnabled()) return null;
    const markName = formatPerfMarkName(owner, step);
    const perfApi = getPerformanceApi();
    perfApi?.mark(markName);
    installGlobal();
    return markName;
  };

  const measure = (
    owner: string,
    step: string,
    startMark: string,
    endMark?: string,
    spanOptions?: PerfSpanOptions,
  ): number | null => {
    if (!options.isEnabled()) return null;
    const measureName = formatPerfMarkName(owner, step);
    const perfApi = getPerformanceApi();
    let durationMs: number | null = null;
    if (perfApi) {
      try {
        const entry = endMark !== undefined
          ? perfApi.measure(measureName, startMark, endMark)
          : perfApi.measure(measureName, startMark);
        if (entry && typeof entry.duration === 'number' && Number.isFinite(entry.duration)) {
          durationMs = entry.duration;
        }
      } catch (error) {
        // 调用方清理或尚未写入起止 mark 时忽略原生 measure 异常，不干扰业务路径。
        void error;
      }
    }
    if (durationMs !== null) {
      recordSample({
        owner,
        step,
        ...(spanOptions?.kind !== undefined ? { kind: spanOptions.kind } : {}),
        durationMs,
        ...(spanOptions?.details !== undefined ? { details: spanOptions.details } : {}),
      });
    }
    return durationMs;
  };

  const startSpan = (owner: string, step: string, spanOptions?: PerfSpanOptions): PerfSpanHandle => {
    if (!options.isEnabled()) return NOOP_SPAN;
    // 校验命名合法性，避免只在 end 时才暴露拼写错误。
    const measureName = formatPerfMarkName(owner, step);
    const seq = ++spanSequence;
    const startMark = formatPerfMarkName(owner, `${step}.start.${seq}`);
    const endMark = formatPerfMarkName(owner, `${step}.end.${seq}`);
    const startedAtMs = nowMs();
    const perfApi = getPerformanceApi();
    perfApi?.mark(startMark);
    installGlobal();

    let settled = false;
    return {
      markStart: startMark,
      end: (endDetails) => {
        if (settled) return null;
        settled = true;
        const finishedAtMs = nowMs();
        let durationMs = Math.max(0, finishedAtMs - startedAtMs);
        if (perfApi) {
          try {
            perfApi.mark(endMark);
            const entry = perfApi.measure(measureName, startMark, endMark);
            if (entry && typeof entry.duration === 'number' && Number.isFinite(entry.duration)) {
              durationMs = entry.duration;
            }
          } catch (error) {
            void error;
          } finally {
            perfApi.clearMarks?.(startMark);
            perfApi.clearMarks?.(endMark);
          }
        }
        const mergedDetails = spanOptions?.details || endDetails
          ? { ...(spanOptions?.details ?? {}), ...(endDetails ?? {}) }
          : undefined;
        recordSample({
          owner,
          step,
          ...(spanOptions?.kind !== undefined ? { kind: spanOptions.kind } : {}),
          timestampMs: finishedAtMs,
          durationMs,
          ...(mergedDetails !== undefined ? { details: mergedDetails } : {}),
        });
        return durationMs;
      },
      cancel: () => {
        if (settled) return;
        settled = true;
        perfApi?.clearMarks?.(startMark);
      },
    };
  };

  const registerBudgets = (owner: string, budgets: readonly PerfBudgetEntry[]): void => {
    if (!isValidPerfOwner(owner)) {
      throw new Error(`[perfObservability] 非法预算 owner: ${owner}`);
    }
    const seenIds = new Set<string>();
    const validated: PerfBudgetEntry[] = [];
    for (const budget of budgets) {
      assertValidBudget(owner, budget);
      if (seenIds.has(budget.id)) {
        throw new Error(`[perfObservability] 重复的预算 id: ${owner}:${budget.id}`);
      }
      seenIds.add(budget.id);
      validated.push({ ...budget });
    }
    if (validated.length === 0) {
      budgetsByOwner.delete(owner);
      return;
    }
    budgetsByOwner.set(owner, Object.freeze(validated));
  };

  const unregisterBudgets = (owner: string): void => {
    budgetsByOwner.delete(owner);
  };

  const resetForTest = (): void => {
    history.length = 0;
    budgetsByOwner.clear();
    spanSequence = 0;
  };

  return {
    api,
    isEnabled: () => options.isEnabled(),
    installGlobal,
    recordSample,
    mark,
    measure,
    startSpan,
    registerBudgets,
    unregisterBudgets,
    resetForTest,
  };
}

const singletonCollector = createPerfCollector({
  isEnabled: isPerfObservabilityEnabled,
  onInstallGlobal: (api) => {
    if (typeof window !== 'undefined') {
      window.__LINNYA_PERF__ ??= api;
    }
  },
});

export function installRendererPerfCollector(): void {
  singletonCollector.installGlobal();
}

export function getRendererPerfCollector(): RendererPerfCollectorApi {
  return singletonCollector.api;
}

export function recordPerfSample(input: PerfSampleInput): PerfSample | null {
  return singletonCollector.recordSample(input);
}

export function markPerf(owner: string, step: string): string | null {
  return singletonCollector.mark(owner, step);
}

export function measurePerf(
  owner: string,
  step: string,
  startMark: string,
  endMark?: string,
  options?: PerfSpanOptions,
): number | null {
  return singletonCollector.measure(owner, step, startMark, endMark, options);
}

export function startPerfSpan(
  owner: string,
  step: string,
  options?: PerfSpanOptions,
): PerfSpanHandle {
  return singletonCollector.startSpan(owner, step, options);
}

export function registerPerfBudgets(owner: string, budgets: readonly PerfBudgetEntry[]): void {
  singletonCollector.registerBudgets(owner, budgets);
}

export function unregisterPerfBudgets(owner: string): void {
  singletonCollector.unregisterBudgets(owner);
}

export function createRendererPerfObservabilityPort(): RendererPerfObservabilityPort {
  return {
    isEnabled: () => singletonCollector.isEnabled(),
    recordPluginSample: (pluginId: string, sample: PluginPerfSampleInput) => {
      const owner = formatPluginPerfOwner(pluginId);
      singletonCollector.recordSample({
        owner,
        step: sample.step,
        ...(sample.kind !== undefined ? { kind: sample.kind } : {}),
        ...(sample.timestampMs !== undefined ? { timestampMs: sample.timestampMs } : {}),
        ...(sample.durationMs !== undefined ? { durationMs: sample.durationMs } : {}),
        ...(sample.details !== undefined ? { details: sample.details } : {}),
      });
    },
    markPlugin: (pluginId: string, step: string) => (
      singletonCollector.mark(formatPluginPerfOwner(pluginId), step)
    ),
    measurePlugin: (pluginId, step, startMark, endMark, options) => (
      singletonCollector.measure(formatPluginPerfOwner(pluginId), step, startMark, endMark, options)
    ),
    startPluginSpan: (pluginId, step, options) => (
      singletonCollector.startSpan(formatPluginPerfOwner(pluginId), step, options)
    ),
  };
}

export function resetRendererPerfCollectorForTest(): void {
  singletonCollector.resetForTest();
  if (typeof window !== 'undefined' && window.__LINNYA_PERF__) {
    delete window.__LINNYA_PERF__;
  }
}

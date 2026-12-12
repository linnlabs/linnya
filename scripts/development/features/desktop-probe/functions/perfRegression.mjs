import assert from 'node:assert/strict';

export const PERF_REPORT_SCHEMA_VERSION = 1;

const VITE_IMPORT_PATTERNS = [
  /\b(?:import|export)\s+(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]/gu,
  /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/gu,
];
const NON_TRANSFORM_URL_PATTERN = /(?:[?&](?:url|raw|worker|sharedworker)(?:&|$)|\.(?:png|jpe?g|gif|webp|ico|svg|woff2?|ttf|otf|wasm)(?:\?|$))/iu;

/**
 * 从 Vite dev server 返回的转换后 ESM 文本中提取同源子模块 URL。
 * 只用于 Node 侧预热 Vite 服务端转换缓存，绝不执行模块代码或进入 Renderer。
 */
export function extractViteModuleUrls(sourceText, baseUrl, origin) {
  if (typeof sourceText !== 'string' || !sourceText) return [];
  const resolvedOrigin = origin ?? new URL(baseUrl).origin;
  const urls = new Set();
  for (const pattern of VITE_IMPORT_PATTERNS) {
    pattern.lastIndex = 0;
    let match;
    while ((match = pattern.exec(sourceText)) !== null) {
      const specifier = match[1]?.trim();
      if (!specifier) continue;
      if (!(specifier.startsWith('/') || specifier.startsWith('./') || specifier.startsWith('../'))) continue;
      if (NON_TRANSFORM_URL_PATTERN.test(specifier)) continue;
      try {
        const resolved = new URL(specifier, baseUrl);
        if (resolved.origin !== resolvedOrigin) continue;
        resolved.hash = '';
        urls.add(`${resolved.pathname}${resolved.search}`);
      } catch {
        // 忽略字符串字面量中无法解析为 URL 的片段
      }
    }
  }
  return [...urls];
}

/** 仅保留两位小数，避免浮点噪声污染回执和波动对比。 */
export function roundPerfMs(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  return Math.round(value * 100) / 100;
}

/** 与 Renderer 统一性能收集口（perfCollector.ts）保持同口径的统计量计算。 */
export function computePerfStatistic(values, statistic) {
  const finite = values.filter(value => typeof value === 'number' && Number.isFinite(value));
  if (finite.length === 0) return null;
  const sorted = [...finite].sort((left, right) => left - right);
  if (statistic === 'median') {
    const middle = Math.floor(sorted.length / 2);
    if (sorted.length % 2 === 1) return sorted[middle];
    return (sorted[middle - 1] + sorted[middle]) / 2;
  }
  if (statistic === 'p95') {
    const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil(sorted.length * 0.95) - 1));
    return sorted[index];
  }
  return sorted[sorted.length - 1];
}

/** 计算点击后指定观察窗内的动画帧间隔分布（默认 400ms，与既有冷进程文档首开测量同口径）。 */
export function computeFrameGaps(framesMs, { windowStartMs = 0, windowEndMs = 400 } = {}) {
  const finite = framesMs.filter(value => typeof value === 'number' && Number.isFinite(value));
  const gaps = [];
  for (let index = 1; index < finite.length; index += 1) {
    const previous = finite[index - 1];
    const current = finite[index];
    if (current >= windowStartMs && previous < windowEndMs && current >= previous) {
      gaps.push(current - previous);
    }
  }
  if (gaps.length === 0) {
    return { frameCount: finite.length, gapCount: 0, peakGapMs: null, p95GapMs: null, avgGapMs: null };
  }
  const sum = gaps.reduce((total, value) => total + value, 0);
  return {
    frameCount: finite.length,
    gapCount: gaps.length,
    peakGapMs: roundPerfMs(computePerfStatistic(gaps, 'max')),
    p95GapMs: roundPerfMs(computePerfStatistic(gaps, 'p95')),
    avgGapMs: roundPerfMs(sum / gaps.length),
  };
}

function normalizeScriptAttribution(scripts) {
  if (!Array.isArray(scripts)) return [];
  return scripts
    .filter(item => item && typeof item === 'object')
    .map(item => ({
      source: typeof item.source === 'string' ? item.source : '',
      name: typeof item.name === 'string' ? item.name : '',
      ...(typeof item.invoker === 'string' && item.invoker ? { invoker: item.invoker } : {}),
      ...(typeof item.invokerType === 'string' && item.invokerType ? { invokerType: item.invokerType } : {}),
      durationMs: roundPerfMs(item.durationMs ?? item.duration) ?? 0,
    }))
    .sort((left, right) => right.durationMs - left.durationMs)
    .slice(0, 5);
}

function normalizeFunctionAttribution(functions) {
  if (!Array.isArray(functions)) return [];
  return functions
    .filter(item => item && typeof item === 'object' && typeof item.samples === 'number' && item.samples > 0)
    .map(item => ({
      name: typeof item.name === 'string' ? item.name : '',
      source: typeof item.source === 'string' ? item.source : '',
      line: Number.isInteger(item.line) ? item.line : null,
      column: Number.isInteger(item.column) ? item.column : null,
      samples: item.samples,
    }))
    .sort((left, right) => right.samples - left.samples)
    .slice(0, 5);
}

function resolveLoafPhase(startTimeMs, durationMs, phaseWindows) {
  if (!Number.isFinite(startTimeMs)) return 'unclassified';
  const endTimeMs = startTimeMs + Math.max(0, durationMs ?? 0);
  for (const window of phaseWindows) {
    if (
      typeof window?.phase === 'string'
      && typeof window.startMs === 'number'
      && typeof window.endMs === 'number'
      && endTimeMs >= window.startMs
      && startTimeMs <= window.endMs
    ) {
      return window.phase;
    }
  }
  return 'unclassified';
}

/**
 * 合并启动期缓冲 LoAF 与交互期观察到的 LoAF（含脚本归因与 V8 采样函数归因）。
 * 同一帧同时出现在两路时按起止时间去重，保留更丰富的归因信息。
 */
export function summarizeLoafEntries(entries, { phaseWindows = [], maxEntries = 50 } = {}) {
  const deduped = [];
  for (const raw of entries ?? []) {
    if (!raw || typeof raw !== 'object') continue;
    const startTimeMs = roundPerfMs(raw.startTimeMs ?? raw.at);
    const durationMs = roundPerfMs(raw.durationMs ?? raw.duration);
    if (startTimeMs === null || durationMs === null) continue;
    const normalized = {
      source: raw.captureSource ?? 'observer',
      phase: typeof raw.phase === 'string' ? raw.phase : resolveLoafPhase(startTimeMs, durationMs, phaseWindows),
      startTimeMs,
      durationMs,
      blockingDurationMs: roundPerfMs(raw.blockingDurationMs ?? raw.blockingDuration) ?? 0,
      scripts: normalizeScriptAttribution(raw.scripts),
      functions: normalizeFunctionAttribution(raw.functions),
    };
    const existingIndex = deduped.findIndex(item => (
      Math.abs(item.startTimeMs - normalized.startTimeMs) <= 1
      && Math.abs(item.durationMs - normalized.durationMs) <= 1
    ));
    if (existingIndex >= 0) {
      const existing = deduped[existingIndex];
      deduped[existingIndex] = {
        ...existing,
        phase: existing.phase !== 'unclassified' ? existing.phase : normalized.phase,
        blockingDurationMs: Math.max(existing.blockingDurationMs, normalized.blockingDurationMs),
        scripts: existing.scripts.length >= normalized.scripts.length ? existing.scripts : normalized.scripts,
        functions: existing.functions.length >= normalized.functions.length ? existing.functions : normalized.functions,
      };
      continue;
    }
    deduped.push(normalized);
  }

  deduped.sort((left, right) => right.durationMs - left.durationMs || left.startTimeMs - right.startTimeMs);

  const byPhase = {};
  let maxDurationMs = 0;
  let totalBlockingDurationMs = 0;
  for (const entry of deduped) {
    maxDurationMs = Math.max(maxDurationMs, entry.durationMs);
    totalBlockingDurationMs += entry.blockingDurationMs;
    const bucket = byPhase[entry.phase] ?? { count: 0, maxDurationMs: 0, totalBlockingDurationMs: 0 };
    bucket.count += 1;
    bucket.maxDurationMs = roundPerfMs(Math.max(bucket.maxDurationMs, entry.durationMs));
    bucket.totalBlockingDurationMs = roundPerfMs(bucket.totalBlockingDurationMs + entry.blockingDurationMs);
    byPhase[entry.phase] = bucket;
  }

  return {
    count: deduped.length,
    maxDurationMs: deduped.length > 0 ? roundPerfMs(maxDurationMs) : 0,
    totalBlockingDurationMs: roundPerfMs(totalBlockingDurationMs) ?? 0,
    byPhase,
    entries: deduped.slice(0, Math.max(1, maxEntries)),
  };
}

/**
 * 严格使用统一性能收集口已注册的 Host / 插件预算定义进行判定，绝不在探针侧新定预算数值。
 * 收集口已有采样时直接沿用收集口评估结果；收集口为 no-data 且场景已按同一指标口径测得样本时，
 * 按同一预算定义（limitMs + statistic）补充评估并标注 source: 'probe-scenario'。
 */
export function evaluatePerfBudgets({
  collectorEvaluations = [],
  probeMeasurements = [],
  unbudgetedMetrics = [],
} = {}) {
  const probeByBudgetId = new Map();
  for (const item of probeMeasurements) {
    if (!item || typeof item.budgetId !== 'string') continue;
    const samples = (item.samplesMs ?? []).filter(value => typeof value === 'number' && Number.isFinite(value));
    if (samples.length > 0) {
      probeByBudgetId.set(item.budgetId, samples);
    }
  }

  const passed = [];
  const exceeded = [];
  const noData = [];

  for (const evaluation of collectorEvaluations) {
    const budget = evaluation?.budget;
    if (!budget || typeof budget.id !== 'string' || typeof budget.limitMs !== 'number' || !Number.isFinite(budget.limitMs)) {
      continue;
    }

    let source = 'collector';
    let sampleCount = typeof evaluation.sampleCount === 'number' ? evaluation.sampleCount : 0;
    let observedMs = roundPerfMs(evaluation.observedMs);

    if ((evaluation.status === 'no-data' || observedMs === null) && probeByBudgetId.has(budget.id)) {
      const samples = probeByBudgetId.get(budget.id);
      source = 'probe-scenario';
      sampleCount = samples.length;
      observedMs = roundPerfMs(computePerfStatistic(samples, budget.statistic));
    }

    if (observedMs === null || sampleCount === 0) {
      noData.push({
        id: budget.id,
        owner: budget.owner,
        step: budget.step,
        metric: budget.metric,
        statistic: budget.statistic,
        limitMs: roundPerfMs(budget.limitMs),
        description: budget.description ?? '',
      });
      continue;
    }

    const limitMs = roundPerfMs(budget.limitMs);
    const diffMs = roundPerfMs(observedMs - limitMs);
    const base = {
      id: budget.id,
      owner: budget.owner,
      step: budget.step,
      metric: budget.metric,
      statistic: budget.statistic,
      source,
      sampleCount,
      observedMs,
      limitMs,
      description: budget.description ?? '',
    };

    if (observedMs <= limitMs) {
      passed.push({
        ...base,
        headroomMs: roundPerfMs(limitMs - observedMs),
        overByMs: 0,
      });
    } else {
      exceeded.push({
        ...base,
        headroomMs: 0,
        overByMs: diffMs,
      });
    }
  }

  const evaluatedCount = passed.length + exceeded.length;
  let state;
  let reason;
  let summary;
  if (evaluatedCount === 0) {
    state = 'failed';
    reason = '统一性能收集口未产出可对照的预算样本';
    summary = 'perf 门失败：未采集到任何可对照 Host/插件预算的有效样本';
  } else if (exceeded.length > 0) {
    state = 'failed';
    const detail = exceeded
      .map(item => `${item.id} ${item.observedMs}ms > ${item.limitMs}ms（超 +${item.overByMs}ms）`)
      .join('、');
    reason = `超预算 ${exceeded.length} 项：${detail}`;
    summary = `perf 门超预算（${exceeded.length} 项超标，${passed.length} 项达标，${noData.length} 项无样本）：${detail}`;
  } else {
    state = 'passed';
    const detail = passed
      .map(item => `${item.id} ${item.observedMs}ms/${item.limitMs}ms（余量 ${item.headroomMs}ms）`)
      .join('、');
    reason = `已评估 ${passed.length} 项预算全部达标`;
    summary = `perf 门通过（${passed.length} 项达标，${noData.length} 项无样本）：${detail}`;
  }

  return {
    budgets: {
      evaluatedCount,
      passedCount: passed.length,
      exceededCount: exceeded.length,
      noDataCount: noData.length,
      passed,
      exceeded,
      noData,
      unbudgetedMetrics: [...unbudgetedMetrics],
    },
    gate: {
      name: 'perf',
      state,
      reason,
      summary,
    },
  };
}

export function buildPerfRegressionReport({
  meta,
  startup,
  viteWarmup = null,
  interactions,
  loaf,
  observability,
  budgetEvaluation,
}) {
  return {
    schemaVersion: PERF_REPORT_SCHEMA_VERSION,
    meta,
    startup,
    ...(viteWarmup !== null ? { viteWarmup } : {}),
    interactions,
    loaf,
    observability,
    budgets: budgetEvaluation.budgets,
    gate: budgetEvaluation.gate,
  };
}

/** 供验收场景调用：预算超标或无样本时抛出标准 AssertionError，使证据清单与 perf 门明确记失败。 */
export function assertPerfGatePassed(report) {
  assert.ok(
    report?.budgets?.evaluatedCount > 0,
    report?.gate?.summary ?? 'perf 门失败：未采集到任何可评估的预算样本',
  );
  assert.equal(
    report.budgets.exceeded.length,
    0,
    report.gate.summary,
  );
}

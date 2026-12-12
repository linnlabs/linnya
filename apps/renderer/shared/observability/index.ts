export type {
  PerfBudgetEntry,
  PerfBudgetEvaluation,
  PerfBudgetEvaluationStatus,
  PerfBudgetMetric,
  PerfBudgetStatistic,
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

export {
  PERF_MARK_NAMESPACE,
  PLUGIN_PERF_OWNER_PREFIX,
  formatPerfMarkName,
  formatPluginPerfOwner,
  isValidPerfMarkName,
  isValidPerfOwner,
  isValidPerfStep,
  parsePerfMarkName,
  type ParsedPerfMarkName,
} from './perfNaming';

export {
  PERF_SAMPLE_HISTORY_LIMIT,
  createPerfCollector,
  createRendererPerfObservabilityPort,
  getRendererPerfCollector,
  installRendererPerfCollector,
  isPerfObservabilityEnabled,
  markPerf,
  measurePerf,
  readPerfNowMs,
  recordPerfSample,
  registerPerfBudgets,
  resolvePerfObservabilityEnabled,
  resetRendererPerfCollectorForTest,
  setPerfObservabilityEnabledOverrideForTest,
  startPerfSpan,
  unregisterPerfBudgets,
  type PerfCollectorInstance,
} from './perfCollector';

export {
  HOST_PERF_BUDGETS,
  ensureHostPerfBudgetsRegistered,
} from './hostPerfBudgets';

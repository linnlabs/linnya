import type { PerfBudgetEntry } from '@plugin/renderer/perfObservability';

/** 知识库插件在包内声明的性能预算表；仅用于开发与探针观测。 */
export const KNOWLEDGE_PERF_BUDGETS: readonly PerfBudgetEntry[] = Object.freeze([
  {
    id: 'knowledge.surface-prepare',
    owner: 'plugin.knowledge',
    step: 'surface-prepare',
    metric: 'duration-ms',
    statistic: 'p95',
    limitMs: 250,
    description: '知识库应用表面导航准备耗时',
  },
]);

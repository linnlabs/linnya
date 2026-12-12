import type { PerfBudgetEntry } from '@plugin/renderer/perfObservability';

/** 多维表格插件在包内声明的性能预算表；仅用于开发与探针观测。 */
export const BASE_PERF_BUDGETS: readonly PerfBudgetEntry[] = Object.freeze([
  {
    id: 'base.first-open',
    owner: 'plugin.base',
    step: 'open.first',
    metric: 'duration-ms',
    statistic: 'median',
    limitMs: 120,
    description: '首次打开多维表格文档至首窗数据可见的耗时',
  },
  {
    id: 'base.grid-scroll-frame',
    owner: 'plugin.base',
    step: 'grid.scroll-frame',
    metric: 'frame-max-ms',
    statistic: 'p95',
    limitMs: 16.7,
    description: '多维表格虚拟网格滚动帧间隔上限',
  },
]);

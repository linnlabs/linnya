import type { PerfBudgetEntry } from '@plugin/renderer/perfObservability';

/** Slides 插件在包内声明的性能预算表；仅用于开发与探针观测。 */
export const SLIDES_PERF_BUDGETS: readonly PerfBudgetEntry[] = Object.freeze([
  {
    id: 'slides.prepare-surface',
    owner: 'plugin.slides',
    step: 'prepare-surface',
    metric: 'duration-ms',
    statistic: 'p95',
    limitMs: 300,
    description: '空闲预热 SlidesPage 与舞台绘制管线的耗时',
  },
  {
    id: 'slides.first-open',
    owner: 'plugin.slides',
    step: 'open.first',
    metric: 'duration-ms',
    statistic: 'median',
    limitMs: 80,
    description: '冷启动后首次打开演示文稿到舞台可见的耗时',
  },
  {
    id: 'slides.reopen',
    owner: 'plugin.slides',
    step: 'open.reopen',
    metric: 'duration-ms',
    statistic: 'median',
    limitMs: 35,
    description: '同进程二次打开演示文稿的耗时',
  },
  {
    id: 'slides.thumbnail-render',
    owner: 'plugin.slides',
    step: 'thumbnail-render',
    metric: 'duration-ms',
    statistic: 'p95',
    limitMs: 50,
    description: '单页幻灯片缩略图渲染耗时',
  },
]);

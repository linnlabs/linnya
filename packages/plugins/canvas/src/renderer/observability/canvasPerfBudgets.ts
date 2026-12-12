import type { PerfBudgetEntry } from '@plugin/renderer/perfObservability';

/** 画布插件在包内声明的性能预算表；随插件注册交给 Host 观测层对照，不写入 Host 预算表。 */
export const CANVAS_PERF_BUDGETS: readonly PerfBudgetEntry[] = Object.freeze([
  {
    id: 'canvas.prepare-surface',
    owner: 'plugin.canvas',
    step: 'prepare-surface',
    metric: 'duration-ms',
    statistic: 'p95',
    limitMs: 250,
    description: '空闲预热 1×1 WebGL 上下文与基础图形管线的耗时',
  },
  {
    id: 'canvas.first-open',
    owner: 'plugin.canvas',
    step: 'open.first',
    metric: 'duration-ms',
    statistic: 'median',
    limitMs: 80,
    description: '冷启动后首次打开画布到首帧可见的耗时',
  },
  {
    id: 'canvas.reopen',
    owner: 'plugin.canvas',
    step: 'open.reopen',
    metric: 'duration-ms',
    statistic: 'median',
    limitMs: 35,
    description: '同进程复用停放 WebGL 上下文再次打开画布的耗时',
  },
  {
    id: 'canvas.frame-interval',
    owner: 'plugin.canvas',
    step: 'interaction.frame',
    metric: 'frame-max-ms',
    statistic: 'p95',
    limitMs: 16.7,
    description: '画布 60Hz 硬件交互帧间隔上限',
  },
]);

import type { PerfBudgetEntry } from '@linnya/plugin-host-contract/renderer/perfObservability';
import { installRendererPerfCollector, registerPerfBudgets } from './perfCollector';

/**
 * Linnya Host 渲染端唯一性能预算表。
 *
 * 规则：
 * - 只覆盖 Host 自己拥有的启动、表面准备、对话、壳层布局与设置弹窗路径；
 * - 插件性能预算由各插件在各自包内声明并通过 `RendererPluginContribution.performanceBudgets` 贡献，不得写进本表；
 * - 首屏入口包体字节预算仍归 `scripts/build/bundle-trace/definitions/rendererEntryBudget.mjs`，不在此重复。
 */
export const HOST_PERF_BUDGETS: readonly PerfBudgetEntry[] = Object.freeze([
  {
    id: 'startup.to-first-paint',
    owner: 'startup',
    step: 'to-first-paint',
    metric: 'startup-ms',
    statistic: 'median',
    limitMs: 300,
    description: '主窗口主题预生效到首帧提交揭示的启动耗时',
  },
  {
    id: 'surface-prep.document',
    owner: 'surface-prep',
    step: 'prepare.document',
    kind: 'surface-prep',
    metric: 'duration-ms',
    statistic: 'p95',
    limitMs: 250,
    description: '内置 Markdown 文档表面在浏览器空闲帧的异步准备耗时',
  },
  {
    id: 'conversation.history-load',
    owner: 'conversation',
    step: 'history-load.ready',
    kind: 'history-load',
    metric: 'duration-ms',
    statistic: 'p95',
    limitMs: 350,
    description: '对话切换后首屏历史消息装载就绪耗时',
  },
  {
    id: 'conversation.long-task',
    owner: 'conversation',
    step: 'long-task.main-thread',
    kind: 'long-task',
    metric: 'duration-ms',
    statistic: 'max',
    limitMs: 100,
    description: '对话交互期单次主线程长任务上限',
  },
  {
    id: 'layout.sidebar-toggle',
    owner: 'layout',
    step: 'sidebar-toggle',
    metric: 'frame-max-ms',
    statistic: 'p95',
    limitMs: 33.4,
    description: '左侧栏展开/收起过渡期间的最大帧间隔',
  },
  {
    id: 'settings.modal-open',
    owner: 'settings',
    step: 'modal-open',
    metric: 'duration-ms',
    statistic: 'median',
    limitMs: 50,
    description: '冷启动后打开设置弹窗到可见的耗时',
  },
]);

export function ensureHostPerfBudgetsRegistered(): void {
  const byOwner = new Map<string, PerfBudgetEntry[]>();
  for (const budget of HOST_PERF_BUDGETS) {
    const group = byOwner.get(budget.owner) ?? [];
    group.push(budget);
    byOwner.set(budget.owner, group);
  }
  for (const [owner, budgets] of byOwner) {
    registerPerfBudgets(owner, budgets);
  }
  installRendererPerfCollector();
}

import { defineStore } from 'pinia';
import { computed, ref, shallowRef } from 'vue';
import type { WorkbenchSummary } from '@app/schemas/workbench';
import { areNeedsUncertain } from '../functions/workbenchProjects';

/** `stale`：有上一次的结果，但最近一次重读失败了。 */
export type WorkbenchLoadState = 'idle' | 'loading' | 'ready' | 'stale' | 'error';

/** 工作台汇总的 Renderer 快照；只保存最近一次读到的结果，读取时机归 orchestration。 */
export const useWorkbenchStore = defineStore('workbench', () => {
  const summary = shallowRef<WorkbenchSummary | null>(null);
  const loadState = ref<WorkbenchLoadState>('idle');
  const needsUserCount = computed(() => summary.value?.needs_user_count ?? 0);
  /** 数字只是已知的部分：角标不能把没读到的来源当成没有。 */
  const isNeedsCountPartial = computed(() => areNeedsUncertain(
    summary.value?.unavailable ?? [],
    loadState.value === 'error' || loadState.value === 'stale'
  ));

  function applySummary(next: WorkbenchSummary): void {
    summary.value = next;
    loadState.value = 'ready';
  }

  function markLoading(): void {
    if (summary.value === null) loadState.value = 'loading';
  }

  /** 已有内容时保留旧内容，但要说明它不是最新的。 */
  function markError(): void {
    loadState.value = summary.value === null ? 'error' : 'stale';
  }

  return { summary, loadState, needsUserCount, isNeedsCountPartial, applySummary, markLoading, markError };
});

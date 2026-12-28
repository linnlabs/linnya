import { defineStore } from 'pinia';
import { computed, ref, shallowRef } from 'vue';
import type { WorkbenchSummary } from '@app/schemas/workbench';
import { areNeedsUncertain } from '../functions/workbenchProjects';
import type { WorkbenchLoadState } from '../definitions/workbenchState';

/** 工作台汇总的 Renderer 快照；只保存最近一次读到的结果，读取时机归 orchestration。 */
export const useWorkbenchStore = defineStore('workbench', () => {
  const summary = shallowRef<WorkbenchSummary | null>(null);
  const activityRevision = ref(0);
  function invalidateActivity(): void {
    activityRevision.value += 1;
  }

  const loadState = ref<WorkbenchLoadState>('idle');
  const needsUserCount = computed(() => summary.value?.attention_count ?? 0);
  /** 数字只是已知的部分：角标不能把没读到的来源当成没有。 */
  const isNeedsCountPartial = computed(() => areNeedsUncertain(
    summary.value?.unavailable ?? [],
    summary.value?.unavailable.includes('inbox') || loadState.value === 'error' || loadState.value === 'stale'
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

  return { activityRevision, invalidateActivity, summary, loadState, needsUserCount, isNeedsCountPartial, applySummary, markLoading, markError };
});

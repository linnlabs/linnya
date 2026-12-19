import { defineStore } from 'pinia';
import { computed, ref, shallowRef } from 'vue';
import type { WorkbenchSummary } from '@app/schemas/workbench';

export type WorkbenchLoadState = 'idle' | 'loading' | 'ready' | 'error';

/** 工作台汇总的 Renderer 快照；只保存最近一次读到的结果，读取时机归 orchestration。 */
export const useWorkbenchStore = defineStore('workbench', () => {
  const summary = shallowRef<WorkbenchSummary | null>(null);
  const loadState = ref<WorkbenchLoadState>('idle');
  const needsUserCount = computed(() => summary.value?.needs_user_count ?? 0);

  function applySummary(next: WorkbenchSummary): void {
    summary.value = next;
    loadState.value = 'ready';
  }

  function markLoading(): void {
    if (summary.value === null) loadState.value = 'loading';
  }

  /** 已有内容时保留旧内容：一次重读失败不该把整页换成错误。 */
  function markError(): void {
    if (summary.value === null) loadState.value = 'error';
  }

  return { summary, loadState, needsUserCount, applySummary, markLoading, markError };
});

import { defineStore } from 'pinia';
import { shallowRef } from 'vue';
import type { WorkbenchBatch } from '@app/schemas/workbench-batch';

/** 正在等用户确认的清单。它只存在于 App Server 的内存里，这里是最近一次读到的样子。 */
export const useWorkbenchBatchStore = defineStore('workbench-batch', () => {
  const batch = shallowRef<WorkbenchBatch | null>(null);

  /** 同一份清单重读时保留原对象，正在勾选的内容不会被重置。 */
  function applyBatch(next: WorkbenchBatch | null): void {
    if (next?.id !== batch.value?.id) batch.value = next;
  }

  return { batch, applyBatch };
});

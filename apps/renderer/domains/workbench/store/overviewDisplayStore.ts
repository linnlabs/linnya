import { defineStore } from 'pinia';
import { computed, ref } from 'vue';
import { getRendererPersistStorage } from '@/shared/persistence/rendererPersistStorage';
import type { OverviewDisplay } from '../definitions/overviewDisplay';
import { normalizeOverviewDisplay, resolveInitialOverviewEntry } from '../functions/overviewDisplay';

/** 只保存本机显示偏好。面板快照和待提交的内容留在本次会话里。 */
export const useOverviewDisplayStore = defineStore('workbench-display', () => {
  const savedDisplay = ref<unknown>(null);
  const display = computed(() => normalizeOverviewDisplay(savedDisplay.value));
  const initialEntry = computed(() => resolveInitialOverviewEntry(savedDisplay.value));

  function update(change: Partial<OverviewDisplay>): void {
    savedDisplay.value = { ...display.value, ...change };
  }

  return { savedDisplay, display, initialEntry, update };
}, {
  persist: {
    key: 'workbench-display',
    storage: getRendererPersistStorage(),
    pick: ['savedDisplay'],
  },
});

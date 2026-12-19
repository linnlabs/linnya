import { ref } from 'vue';
import { defineStore } from 'pinia';

/**
 * 是否从工作台点进了别处。只记“有没有”：滚动和展开由工作台自己的视图 store 保存，
 * 这里不重复。去往别的整页时由导航清除。
 */
export const useWorkbenchReturnStore = defineStore('workbench-return', () => {
  const available = ref(false);

  function markDeparture(): void {
    available.value = true;
  }

  function clear(): void {
    available.value = false;
  }

  return { available, markDeparture, clear };
});

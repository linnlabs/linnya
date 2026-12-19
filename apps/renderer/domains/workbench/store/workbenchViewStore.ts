import { defineStore } from 'pinia';
import { ref } from 'vue';

/** 工作台离开前的样子：展开了哪些段落、滚到哪里。点进别处再返回时据此恢复。 */
export const useWorkbenchViewStore = defineStore('workbench-view', () => {
  const expanded = ref<ReadonlySet<string>>(new Set());
  const scrollTop = ref(0);

  function toggle(key: string): void {
    const next = new Set(expanded.value);
    if (!next.delete(key)) next.add(key);
    expanded.value = next;
  }

  function rememberScroll(top: number): void {
    scrollTop.value = top;
  }

  return { expanded, scrollTop, toggle, rememberScroll };
});

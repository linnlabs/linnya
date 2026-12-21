import { defineStore } from 'pinia';
import { shallowRef } from 'vue';

export type SlidesHistoryView = 'preview' | 'compare';

/**
 * 历史面板里正在用的查看方式。换一个版本时 Host 会重新装入预览组件，
 * 状态放在组件外，连着看几个版本的对比时才不会每次都跳回预览。
 * 只对这一份文稿有效：打开另一份文稿的历史仍从预览开始。
 */
export const useSlidesHistoryViewStore = defineStore('slides-history-view', () => {
  const chosen = shallowRef<{ readonly documentId: string; readonly view: SlidesHistoryView } | null>(null);
  function viewOf(documentId: string): SlidesHistoryView {
    return chosen.value?.documentId === documentId ? chosen.value.view : 'preview';
  }
  function select(documentId: string, view: SlidesHistoryView): void { chosen.value = { documentId, view }; }
  return { viewOf, select };
});

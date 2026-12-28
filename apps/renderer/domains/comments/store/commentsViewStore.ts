import { defineStore } from 'pinia';
import { ref } from 'vue';
import { getRendererPersistStorage } from '@/shared/persistence/rendererPersistStorage';
import type { CommentDisplayMode } from '../definitions/commentUi';

/** 评论在界面上怎么摆，顶栏、右侧列表和内容旁的卡片共用。 */
export const useCommentsViewStore = defineStore('comments-view', () => {
  /** 右侧列表是否打开。换文档时保持打开，方便连着处理几份；下次启动从关闭开始。 */
  const listOpen = ref(false);
  const display = ref<CommentDisplayMode>('cards');

  function setListOpen(open: boolean): void {
    listOpen.value = open;
  }

  function setDisplay(mode: CommentDisplayMode): void {
    display.value = mode;
  }

  return { listOpen, display, setListOpen, setDisplay };
}, {
  persist: {
    key: 'comments-view',
    storage: getRendererPersistStorage(),
    pick: ['display'],
  },
});

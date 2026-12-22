import { defineStore } from 'pinia';
import { ref } from 'vue';

/**
 * 评论回复草稿的内存暂存：按讨论编号保存尚未发送的回复文字，
 * 切换同一处另一条讨论、切换页签或卡片卸载重挂后草稿不丢失；不持久化到磁盘。
 */
export const useCommentDraftStore = defineStore('comments-reply-drafts', () => {
  const drafts = ref<Record<string, string>>({});

  function readDraft(threadId: string): string {
    return drafts.value[threadId] ?? '';
  }

  function setDraft(threadId: string, value: string): void {
    if (value.length === 0) {
      clearDraft(threadId);
      return;
    }
    drafts.value[threadId] = value;
  }

  function clearDraft(threadId: string): void {
    if (!(threadId in drafts.value)) return;
    const next = { ...drafts.value };
    delete next[threadId];
    drafts.value = next;
  }

  return {
    drafts,
    readDraft,
    setDraft,
    clearDraft,
  };
});

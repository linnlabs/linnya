import { defineStore } from 'pinia';
import { ref } from 'vue';

/**
 * 没写完的回复（按讨论编号）和修改（按评论编号）的内存暂存：
 * 切换同一处另一条讨论、切换页签、换显示方式或卡片卸载重挂后不丢失；不持久化到磁盘。
 * 修改到一半时有记录，空字符串也算（用户删光了还没存），取消或保存后才清掉。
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
    delete pickedAgentIds.value[threadId];
    if (!(threadId in drafts.value)) return;
    const next = { ...drafts.value };
    delete next[threadId];
    drafts.value = next;
  }

  /**
   * 没写完的评论里，最近一次从名单选了谁（回复按讨论编号，新评论按草稿编号）。
   * 交给谁只看正文里的“@名字”，这里只在两个 Agent 重名时用来分清是哪一个。
   */
  const pickedAgentIds = ref<Record<string, string>>({});

  function readPickedAgent(draftId: string): string | null {
    return pickedAgentIds.value[draftId] ?? null;
  }

  function setPickedAgent(draftId: string, agentId: string): void {
    pickedAgentIds.value[draftId] = agentId;
  }

  const edits = ref<Record<string, string>>({});

  function readEdit(commentId: string): string | null {
    return edits.value[commentId] ?? null;
  }

  function setEdit(commentId: string, value: string): void {
    edits.value[commentId] = value;
  }

  function clearEdit(commentId: string): void {
    const next = { ...edits.value };
    delete next[commentId];
    edits.value = next;
  }

  return {
    drafts,
    readDraft,
    setDraft,
    clearDraft,
    readPickedAgent,
    setPickedAgent,
    edits,
    readEdit,
    setEdit,
    clearEdit,
  };
});

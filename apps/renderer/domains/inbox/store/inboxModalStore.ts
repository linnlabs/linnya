import { defineStore } from 'pinia';
import { ref } from 'vue';

export interface OpenProjectInboxModalParams {
  readonly projectId: string;
  readonly itemId?: string | null;
}

/**
 * 项目收件箱弹层的开关与目标项目/来件状态。
 * 不引入新的全局页面场景，作为项目范围内的轻量导航弹层打开与关闭。
 */
export const useInboxModalStore = defineStore('inbox-modal', () => {
  const visible = ref(false);
  const projectId = ref<string | null>(null);
  const targetItemId = ref<string | null>(null);
  /** 每次显式打开都递增，保证同一项目再次点系统通知定位到另一条来件时能重新聚焦。 */
  const openSeq = ref(0);

  function open(params: OpenProjectInboxModalParams): void {
    const normalizedProjectId = params.projectId.trim();
    if (!normalizedProjectId) return;
    const normalizedItemId = params.itemId?.trim() || null;
    projectId.value = normalizedProjectId;
    targetItemId.value = normalizedItemId;
    openSeq.value += 1;
    visible.value = true;
  }

  function clearTargetItem(): void {
    targetItemId.value = null;
  }

  function close(): void {
    visible.value = false;
    projectId.value = null;
    targetItemId.value = null;
  }

  return {
    visible,
    projectId,
    targetItemId,
    openSeq,
    open,
    clearTargetItem,
    close,
  };
});

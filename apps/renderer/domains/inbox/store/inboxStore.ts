import { defineStore } from 'pinia';
import { ref } from 'vue';

/**
 * 按项目隔离的收件箱变更序号快照。
 * 待处理总数统一由 workbench summary 的 `needs_user_count` 提供，本 store 不再维护第二套计数。
 */
export const useInboxStore = defineStore('inbox', () => {
  const changeSeqByProject = ref<Readonly<Record<string, number>>>({});

  function changeSeqOf(projectId: string | null | undefined): number {
    if (!projectId) return 0;
    return changeSeqByProject.value[projectId] ?? 0;
  }

  function noteProjectChanged(projectId: string): void {
    const normalizedId = projectId.trim();
    if (!normalizedId) return;
    changeSeqByProject.value = {
      ...changeSeqByProject.value,
      [normalizedId]: (changeSeqByProject.value[normalizedId] ?? 0) + 1,
    };
  }

  function clearProject(projectId: string): void {
    const normalizedId = projectId.trim();
    if (!normalizedId) return;
    if (Object.prototype.hasOwnProperty.call(changeSeqByProject.value, normalizedId)) {
      const nextSeq = { ...changeSeqByProject.value };
      delete nextSeq[normalizedId];
      changeSeqByProject.value = nextSeq;
    }
  }

  return {
    changeSeqByProject,
    changeSeqOf,
    noteProjectChanged,
    clearProject,
  };
});

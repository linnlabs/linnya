import { defineStore } from 'pinia';
import { ref } from 'vue';
import type { InboxProjectCounts } from '../definitions/inbox';

const EMPTY_COUNTS: InboxProjectCounts = { pendingCount: 0, unreadCount: 0 };

/**
 * 按项目严格隔离的收件箱计数与变更序号快照。
 * 只保存同步状态与纯写入动作；异步拉取和推送订阅由 orchestration 负责。
 */
export const useInboxStore = defineStore('inbox', () => {
  const countsByProject = ref<Readonly<Record<string, InboxProjectCounts>>>({});
  const changeSeqByProject = ref<Readonly<Record<string, number>>>({});

  function countsOf(projectId: string | null | undefined): InboxProjectCounts {
    if (!projectId) return EMPTY_COUNTS;
    return countsByProject.value[projectId] ?? EMPTY_COUNTS;
  }

  function pendingCountOf(projectId: string | null | undefined): number {
    return countsOf(projectId).pendingCount;
  }

  function unreadCountOf(projectId: string | null | undefined): number {
    return countsOf(projectId).unreadCount;
  }

  function changeSeqOf(projectId: string | null | undefined): number {
    if (!projectId) return 0;
    return changeSeqByProject.value[projectId] ?? 0;
  }

  function hasProjectSnapshot(projectId: string): boolean {
    return Object.prototype.hasOwnProperty.call(countsByProject.value, projectId);
  }

  function applyProjectCounts(projectId: string, counts: InboxProjectCounts): void {
    const normalizedId = projectId.trim();
    if (!normalizedId) return;
    countsByProject.value = {
      ...countsByProject.value,
      [normalizedId]: {
        pendingCount: Math.max(0, Math.floor(counts.pendingCount)),
        unreadCount: Math.max(0, Math.floor(counts.unreadCount)),
      },
    };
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
    if (Object.prototype.hasOwnProperty.call(countsByProject.value, normalizedId)) {
      const nextCounts = { ...countsByProject.value };
      delete nextCounts[normalizedId];
      countsByProject.value = nextCounts;
    }
    if (Object.prototype.hasOwnProperty.call(changeSeqByProject.value, normalizedId)) {
      const nextSeq = { ...changeSeqByProject.value };
      delete nextSeq[normalizedId];
      changeSeqByProject.value = nextSeq;
    }
  }

  return {
    countsByProject,
    changeSeqByProject,
    countsOf,
    pendingCountOf,
    unreadCountOf,
    changeSeqOf,
    hasProjectSnapshot,
    applyProjectCounts,
    noteProjectChanged,
    clearProject,
  };
});

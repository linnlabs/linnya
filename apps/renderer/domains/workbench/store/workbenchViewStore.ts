import { defineStore } from 'pinia';
import { ref } from 'vue';
import type { QuestionnaireAnswers } from '@app/schemas';
import type { OverviewNeedItem } from '../functions/overviewProjection';

export type WorkbenchActivePanel =
  | { readonly kind: 'need'; readonly key: string; readonly snapshot: OverviewNeedItem }
  | { readonly kind: 'project'; readonly projectId: string };

export interface TaskReturnDraft {
  readonly open: boolean;
  readonly note: string;
  readonly pendingRequest: {
    readonly revision: number;
    readonly note: string;
    readonly requestId: string;
  } | null;
}

export interface TaskApproveRequest {
  readonly revision: number;
  readonly requestId: string;
}

/** 总览离开前的样子、打开的左栏面板和未提交草稿；应用重启后清空。 */
export const useWorkbenchViewStore = defineStore('workbench-view', () => {
  const scrollTop = ref(0);
  const savedOverviewScrollTop = ref<number | null>(null);
  const activePanel = ref<WorkbenchActivePanel | null>(null);
  const reviewGroupExpanded = ref(false);

  const taskReturnDrafts = ref<Record<string, TaskReturnDraft>>({});
  const taskApproveRequests = ref<Record<string, TaskApproveRequest>>({});
  const questionDrafts = ref<Record<string, QuestionnaireAnswers>>({});

  function rememberScroll(top: number): void {
    scrollTop.value = top;
  }

  function rememberOverviewScroll(top: number | null): void {
    savedOverviewScrollTop.value = top;
  }

  function openNeedPanel(item: OverviewNeedItem): void {
    activePanel.value = { kind: 'need', key: item.key, snapshot: item };
  }

  function syncNeedSnapshot(item: OverviewNeedItem): void {
    if (activePanel.value?.kind === 'need' && activePanel.value.key === item.key) {
      activePanel.value = { kind: 'need', key: item.key, snapshot: item };
    }
  }

  function openProjectPanel(projectId: string): void {
    activePanel.value = { kind: 'project', projectId };
  }

  function closePanel(): void {
    activePanel.value = null;
  }

  function setReviewGroupExpanded(expanded: boolean): void {
    reviewGroupExpanded.value = expanded;
  }

  function readTaskReturnDraft(key: string): TaskReturnDraft {
    return taskReturnDrafts.value[key] ?? { open: false, note: '', pendingRequest: null };
  }

  function writeTaskReturnDraft(key: string, draft: TaskReturnDraft): void {
    taskReturnDrafts.value = { ...taskReturnDrafts.value, [key]: draft };
  }

  function clearTaskDrafts(key: string): void {
    if (key in taskReturnDrafts.value) {
      const next = { ...taskReturnDrafts.value };
      delete next[key];
      taskReturnDrafts.value = next;
    }
    if (key in taskApproveRequests.value) {
      const next = { ...taskApproveRequests.value };
      delete next[key];
      taskApproveRequests.value = next;
    }
  }

  function readTaskApproveRequest(key: string): TaskApproveRequest | null {
    return taskApproveRequests.value[key] ?? null;
  }

  function writeTaskApproveRequest(key: string, request: TaskApproveRequest | null): void {
    if (request === null) {
      if (!(key in taskApproveRequests.value)) return;
      const next = { ...taskApproveRequests.value };
      delete next[key];
      taskApproveRequests.value = next;
      return;
    }
    taskApproveRequests.value = { ...taskApproveRequests.value, [key]: request };
  }

  function readQuestionDraft(key: string): QuestionnaireAnswers | null {
    return questionDrafts.value[key] ?? null;
  }

  function writeQuestionDraft(key: string, draft: QuestionnaireAnswers): void {
    questionDrafts.value = { ...questionDrafts.value, [key]: draft };
  }

  function clearQuestionDraft(key: string): void {
    if (!(key in questionDrafts.value)) return;
    const next = { ...questionDrafts.value };
    delete next[key];
    questionDrafts.value = next;
  }

  return {
    scrollTop,
    savedOverviewScrollTop,
    activePanel,
    reviewGroupExpanded,
    taskReturnDrafts,
    taskApproveRequests,
    questionDrafts,
    rememberScroll,
    rememberOverviewScroll,
    openNeedPanel,
    syncNeedSnapshot,
    openProjectPanel,
    closePanel,
    setReviewGroupExpanded,
    readTaskReturnDraft,
    writeTaskReturnDraft,
    clearTaskDrafts,
    readTaskApproveRequest,
    writeTaskApproveRequest,
    readQuestionDraft,
    writeQuestionDraft,
    clearQuestionDraft,
  };
});

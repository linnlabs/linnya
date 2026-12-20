import { defineStore } from 'pinia';
import { ref } from 'vue';
import type { QuestionnaireAnswers } from '@app/schemas';
import type { OverviewNeedItem } from '../definitions/overviewProjection';
import type { OverviewPage } from '../definitions/overviewDisplay';
import type { ActivityPosition, OverviewScroll, TaskApproveRequest, TaskReturnDraft, WorkbenchActivePanel } from '../definitions/workbenchState';

/** 只在返回总览时恢复原页、两侧滚动位置和打开的面板，表单草稿则在切页时也保留。 */
export const useWorkbenchViewStore = defineStore('workbench-view', () => {
  const page = ref<OverviewPage>('needs');
  const scroll = ref<OverviewScroll>({ list: 0, panel: 0, beforeOpen: 0 });
  const activityPosition = ref<ActivityPosition | null>(null);
  /** 已处理列表的滚动位置。非空时“等你处理”显示这份列表。 */
  const handledScroll = ref<number | null>(null);
  const activePanel = ref<WorkbenchActivePanel | null>(null);

  const taskReturnDrafts = ref<Record<string, TaskReturnDraft>>({});
  const taskApproveRequests = ref<Record<string, TaskApproveRequest>>({});
  const questionDrafts = ref<Record<string, QuestionnaireAnswers>>({});

  function enterPage(next: OverviewPage): void {
    page.value = next;
    activityPosition.value = null;
    handledScroll.value = null;
    activePanel.value = null;
    scroll.value = { list: 0, panel: 0, beforeOpen: 0 };
  }

  function rememberActivity(position: ActivityPosition): void {
    activityPosition.value = position;
  }

  function openHandled(scrollTop = 0): void {
    handledScroll.value = scrollTop;
  }

  function closeHandled(): void {
    handledScroll.value = null;
  }

  function rememberScroll(position: OverviewScroll): void {
    scroll.value = position;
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
    page,
    scroll,
    activePanel,
    enterPage,
    taskReturnDrafts,
    taskApproveRequests,
    questionDrafts,
    activityPosition,
    rememberActivity,
    handledScroll,
    openHandled,
    closeHandled,
    rememberScroll,
    openNeedPanel,
    syncNeedSnapshot,
    openProjectPanel,
    closePanel,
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

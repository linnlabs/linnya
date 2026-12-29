<!--
  apps/renderer/app/pages/WorkbenchPage/WorkbenchPage.vue

  总览页面：装配 workbench 领域的整页视图，把 Agent 与工具的说法、文档摘要与只读预览、
  决策卡、问卷、命令审批、来件列表/详情和“点开原处”接到各自 owner。
-->
<template>
  <WorkbenchView
    :summary="summary"
    :entry="scene"
    :incoming-feed="incomingFeed"
    :load-state="store.loadState"
    @open="openTarget"
    @retry="refreshWorkbench"
    @choose-progress="chooseProgress"
    @clear-progress="project => saveProgress(() => clearProgressDocument(project.project_id))"
  >
    <template #excerpt="{ markdown }">
      <MarkstreamRenderer :content="markdown" />
    </template>

    <template v-if="decisionCardPort" #decision="{ card, onAnswered }">
      <WorkbenchDecisionDetail
        :key="card.id"
        :card-id="card.id"
        :working="statusOf(card.conversation_id) === 'running'"
        :port="decisionCardPort"
        :complete="onAnswered"
      />
    </template>

    <template #question="{ item, onCompleted }">
      <WorkbenchQuestionDetail
        v-if="item.need.kind === 'question'"
        :key="item.key"
        :need-key="item.key"
        :run-id="item.need.run_id"
        :complete="onCompleted"
      />
    </template>

    <template #approval="{ item, onCompleted }">
      <WorkbenchApprovalDetail
        v-if="item.need.kind === 'approval'"
        :key="item.key"
        :conversation-id="item.need.conversation_id"
        :panel-title="item.title"
        :open-target="item.openTarget"
        @submitting="id => trackApproval(id, onCompleted)"
        @open="openTarget"
      />
    </template>

    <template #incomingDetail="{ projectId, itemId, projectName, projectVisible, onHandled, onClose }">
      <WorkbenchInboxDetail
        :key="`${projectId}:${itemId}`"
        :project-id="projectId"
        :item-id="itemId"
        :project-name="projectName"
        :project-visible="projectVisible"
        @handled="onHandled"
        @close="onClose"
      />
    </template>

    <template #preview="{ projectId, documentId, title, documentType }">
      <DocumentPreviewThumbnail
        :project-id="projectId"
        :document-id="documentId"
        :title="title"
        :document-type="documentType"
        :virtual-width-px="THUMBNAIL_PAGE_WIDTH_PX"
      />
    </template>
  </WorkbenchView>

  <ProgressDocumentDialog
    :visible="choosing !== null"
    :current-document-id="choosing?.progress?.document_node_id ?? null"
    :search="searchProgressDocuments"
    @close="choosing = null"
    @select="selectProgress"
  />
</template>

<script setup lang="ts">
import { computed, defineAsyncComponent, onBeforeUnmount, provide, shallowRef } from 'vue';
import type { DocumentReferenceCandidate } from '@app/schemas';
import type { WorkbenchProject } from '@app/schemas/workbench';
import { errorToString } from '@linnya/foundation';
import { queryDocumentReferences } from '@plugin/renderer/documentReferences';
import { useNotificationStore } from '@/app/notification';
import { DocumentPreviewThumbnail } from '@/app/workflows/document-preview';
import { useConversationRunStatus, useInterruptionSeen } from '@/domains/conversation/features/conversation-activity';
import { findDecisionCardPort } from '@/domains/conversation/features/decision-cards';
import { useInboxOverviewFeed, useInboxSettingsModalStore } from '@/domains/inbox';
import {
  buildIncomingRowKey,
  clearProgressDocument,
  hideSeenNotices,
  ProgressDocumentDialog,
  refreshWorkbench,
  setProgressDocument,
  useWorkbenchLocalization,
  useOverviewDisplayStore,
  useWorkbenchStore,
  useWorkbenchViewStore,
  watchWorkbench,
  WORKBENCH_PRESENTATION_KEY,
  WorkbenchView,
  type OverviewIncomingEntry,
  type OverviewIncomingFeed,
  type WorkbenchEntryRequest,
} from '@/domains/workbench';
import WorkbenchApprovalDetail from './WorkbenchApprovalDetail.vue';
import WorkbenchDecisionDetail from './WorkbenchDecisionDetail.vue';
import WorkbenchInboxDetail from './WorkbenchInboxDetail.vue';
import WorkbenchQuestionDetail from './WorkbenchQuestionDetail.vue';
import { useWorkbenchApprovalCompletion } from './orchestration/useWorkbenchApprovalCompletion';
import { useWorkbenchNavigation } from './orchestration/useWorkbenchNavigation';
import { useWorkbenchPresentation } from './orchestration/useWorkbenchPresentation';

/** 进展文档摘录用对话正文的同一个渲染器，标题、列表、链接的样子一致。 */
const MarkstreamRenderer = defineAsyncComponent(
  () => import('@/domains/conversation/ui/message/components/MarkstreamRenderer.vue'),
);

defineProps<{ readonly scene: WorkbenchEntryRequest }>();

/** 缩略图按更宽的版心排版再缩小，看起来是一页纸，纸上的标题不会比界面文字还大。 */
const THUMBNAIL_PAGE_WIDTH_PX = 480;

/** 进展摘要取自正文，目前只有 Markdown 文档能作为进展文档。 */
const MARKDOWN_NODE_TYPE = 'document';

const store = useWorkbenchStore();
const preferences = useOverviewDisplayStore();
const view = useWorkbenchViewStore();
const inboxSettingsModal = useInboxSettingsModalStore();
const notifications = useNotificationStore();
const { workbenchMessage } = useWorkbenchLocalization();
const openTarget = useWorkbenchNavigation();
provide(WORKBENCH_PRESENTATION_KEY, useWorkbenchPresentation());

// 运行的失败和中断与侧栏记号共用“看过”的记录；定时任务暂停不属于某次运行，恢复之前一直提示。
const isInterruptionSeen = useInterruptionSeen();
const summary = computed(() => store.summary && hideSeenNotices(store.summary, notice => (
  notice.conversation_id !== null
  && isInterruptionSeen({ conversationId: notice.conversation_id, runId: notice.id, endedAt: notice.at })
)));

const inboxProjects = computed(() => summary.value?.projects ?? []);
const incomingFeedEnabled = computed(() => (
  summary.value !== null
  && view.page === 'needs'
  && view.handledScroll === null
  && (view.needsType === 'all' || view.needsType === 'incoming')
));
const rawIncomingFeed = useInboxOverviewFeed({
  projects: inboxProjects,
  projectId: computed(() => view.needsProjectId),
  status: computed(() => (view.needsType === 'incoming' ? view.incomingStatus : 'pending')),
  enabled: incomingFeedEnabled,
  order: computed(() => preferences.display.needs.sort === 'oldest' ? 'oldest' : 'newest'),
});

const incomingFeed = computed<OverviewIncomingFeed>(() => ({
  available: rawIncomingFeed.available.value,
  items: rawIncomingFeed.items.value.map<OverviewIncomingEntry>(item => ({
    key: buildIncomingRowKey(item.project_id, item.id),
    projectId: item.project_id,
    itemId: item.id,
    title: item.title,
    source: item.source,
    sender: item.sender,
    summary: item.summary,
    direction: item.direction,
    receivedAt: item.received_at,
    handledAt: item.handled_at,
    unread: item.read_at === null,
    handled: item.handled_at !== null,
  })),
  loading: rawIncomingFeed.loading.value,
  loadingMore: rawIncomingFeed.loadingMore.value,
  failed: rawIncomingFeed.failed.value,
  hasMore: rawIncomingFeed.hasMore.value,
  loadMore: rawIncomingFeed.loadMore,
  retry: rawIncomingFeed.retry,
  openSettings: rawIncomingFeed.available.value
    ? (projectId: string | null) => inboxSettingsModal.open({ projectId })
    : undefined,
}));

const decisionCardPort = findDecisionCardPort();
const trackApproval = useWorkbenchApprovalCompletion();
const { statusOf } = useConversationRunStatus();

const stopWatching = watchWorkbench();
onBeforeUnmount(stopWatching);

const choosing = shallowRef<WorkbenchProject | null>(null);

function chooseProgress(project: WorkbenchProject): void {
  choosing.value = project;
}

async function searchProgressDocuments(keyword: string): Promise<readonly DocumentReferenceCandidate[]> {
  if (!choosing.value) return [];
  const found = await queryDocumentReferences({ projectId: choosing.value.project_id, keyword, limit: 50 });
  return found.filter(candidate => candidate.nodeType === MARKDOWN_NODE_TYPE);
}

async function selectProgress(documentId: string): Promise<void> {
  const project = choosing.value;
  choosing.value = null;
  if (project) await saveProgress(() => setProgressDocument(project.project_id, documentId));
}

async function saveProgress(save: () => Promise<void>): Promise<void> {
  try {
    await save();
    await refreshWorkbench();
  } catch (error: unknown) {
    console.warn('[workbench] 保存进展文档失败', error);
    notifications.show(workbenchMessage('workbench.progress.saveFailed', { reason: errorToString(error) }), 'error');
  }
}
</script>

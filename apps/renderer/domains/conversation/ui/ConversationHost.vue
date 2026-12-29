<!-- apps/renderer/features/conversation/ui/ConversationHost.vue -->
<template>
  <div
    class="conversation-host"
    ref="overlayScrollHostRef"
    :data-conversation-content-state="conversationContentState"
    :data-conversation-timeline="isTimelineExpanded ? 'expanded' : undefined"
    :data-overlay-scroll-theme="useOwnScrollViewport ? 'linnya' : undefined"
    :data-overlay-scroll-visibility="useOwnScrollViewport ? 'strict-hover' : undefined"
  >

    <div
      ref="conversationViewportRef"
      class="conversation-host-viewport"
      :data-conversation-scroll-viewport="useOwnScrollViewport ? 'true' : undefined"
    >
      <!-- 对话内容区域（包含时间轴） -->
      <div class="panel-content" ref="panelContentRef">
        <!-- 隐藏宿主不能继续持有虚拟列表和 DOM observers。 -->
        <!-- 历史窗口和消息组件并行加载，两者就绪前沿用同一骨架，输入框始终由 Host 同步挂载。 -->
        <div
          v-if="isConversationViewActive && conversationRenderScopeId && !views"
          class="conversation-view-container conversation-view-wrapper is-history-loading"
        >
          <div class="conversation-view">
            <div class="conversation-content">
              <MessageWindowUnavailable v-if="loadFailed" />
              <ConversationHistorySkeleton v-else />
            </div>
          </div>
        </div>
        <views.ConversationView
          ref="conversationViewRef"
          v-else-if="views && isConversationViewActive && conversationRenderScopeId && !subrunDetailScope"
          :key="conversationRenderScopeId"
          :conversation-id="conversationRenderScopeId"
          :message-entry-animation="messageEntryAnimation"
          :messages="activeMessages"
          :isLoading="isLoading"
          :isTimelineCollapsed="isTimelineCollapsed"
          :is-history-replay-loading="isHistoryReplayLoading"
          :use-overlay-scroll-viewport="!useOwnScrollViewport"
          :has-more-before="messageWindowHasMoreBefore"
          :has-more-after="messageWindowHasMoreAfter"
          :leading-turn="messageWindowLeadingTurn"
          :foldable-turn-ids="messageWindowFoldableTurnIds"
          :turn-agents="messageWindowTurnAgents"
          :message-window-status="messageWindowStatus"
          :message-window-loading-mode="messageWindowLoadingMode"
          :is-window-navigating="isWindowNavigating"
          class="conversation-view-container"
          @timeline-positions-change="handleTimelinePositionsChange"
          @scroll-to-bottom-visibility-change="handleScrollToBottomVisibilityChange"
          @load-before-requested="handleLoadBeforeRequested"
          @load-after-requested="handleLoadAfterRequested"
        />

        <views.SubrunDetailSurface
          v-else-if="views && isConversationViewActive && subrunDetailScope"
          :key="`${subrunDetailScope.parentToolCallId}:${subrunDetailScope.subrunId}`"
          :scope="subrunDetailScope"
          :messages="activeMessages"
          class="conversation-view-container"
        />

        <template v-if="!conversationRenderScopeId">
          <ClientNoticeMessageComponent v-for="notice in localNotices" :key="notice.id" :message="notice" />
        </template>

        <!-- 🆕 时间轴导航 - 绝对定位在右侧，固定不滚动 -->
        <TimelineNav
          v-if="isConversationViewActive && !subrunDetailScope && hasTimelineMessages"
          :markers="timelineMarkers"
          :scroll-container="conversationScrollContainer"
          :positions="timelinePositions"
          :is-collapsed="isTimelineCollapsed"
          @navigate-to-visual-turn="handleNavigateToVisualTurn"
        />
      </div>

      <!-- 底部输入区域 -->
      <div ref="footerRef" class="panel-footer">
        <ScrollToBottomButton
          v-if="!subrunDetailScope"
          class="conversation-scroll-to-bottom"
          :show="showScrollToBottomButton"
          @click="handleScrollToBottomClick"
        />
        <CommandApprovalPanel :conversation-id="assistantStore.activeConversationId" />
        <AiAssistantInput
          v-if="!subrunDetailScope"
          :placeholder="inputPlaceholder"
          :variant="inputVariant"
          :disabled="isComposerLocked"
          :on-user-message-committed="handleUserMessageCommitted"
        />
        <SubrunDetailFooterPanel
          v-else-if="subrunDetailParentMessage && subrunDetailScope"
          :parent-message="subrunDetailParentMessage"
          :subrun-id="subrunDetailScope.subrunId"
          :conversation-id="subrunDetailScope.conversationId"
        />
      </div>

    </div>
  </div>
</template>

<script setup lang="ts">
import { cancelAssistantActivity } from '../assistantActions';
import { useConversationComposerHeightReporting } from './composables/useConversationComposerHeightReporting';
import { useConversationWindowNavigation } from './conversationView/composables/useConversationWindowNavigation';
import { computed, ref, onBeforeUnmount, onMounted, nextTick, provide, watch } from 'vue';
import type { ConversationMessageId } from '@app/schemas';
import type { ConversationSurfaceVariant } from '../definitions/conversationPresentation';
import type { MessageEntryAnimationPort } from '../definitions/messageEntryAnimation';
import { useOverlayScrollViewport } from '@linnya/renderer-ui/scroll';
import { useNotificationStore } from '@/app/notification';
import { useAssistantStore } from '../store/assistantStore';
import { useConversationContentPhaseSelector } from '../store/conversationContentPhaseSelector';
import { useMessageWindowStore } from '../message-window';
import { loadHistoryWindowBefore } from '../history/orchestration/historyWindowBeforeLoader';
import type { LoadBeforeRequest } from './conversationView/functions/historyBackfillPolicy';
import { loadHistoryWindowAfter } from '../history/orchestration/historyWindowAfterLoader';
import { ensureHistoryWindowTailForBottom } from '../history';
import MessageWindowUnavailable from '../message-window/ui/MessageWindowUnavailable.vue';
import ConversationHistorySkeleton from './conversationView/components/ConversationHistorySkeleton.vue';
import { useConversationViews } from './conversationView/composables/useConversationViews';
import AiAssistantInput from './AiAssistantInput.vue';
import { useClientNoticePresentation } from '../features/client-notices';
import ClientNoticeMessageComponent from '../features/client-notices/ui/ClientNoticeMessage.vue';
import TimelineNav from './components/timeline/TimelineNav.vue';
import { ScrollToBottomButton } from '@linnya/renderer-ui';
import CommandApprovalPanel from '../features/command-approval/ui/CommandApprovalPanel.vue';
import { resolveScrollContainer } from './conversationView/utils/resolveScrollContainer';
import {
  isConversationComposerLockedPhase,
  isConversationHistoryPendingPhase,
} from '../functions/conversationContentPhase';
import {
  isTimelineNavigationAbortError,
  navigateToTimelineVisualTurn,
  useTimelineTurnIndex,
  waitForTimelineVisualTurnMounted,
  type TimelineMarker,
} from '../features/timeline';
import type { PositionInfo } from './components/timeline/composables/useTimelinePositions';
import { useConversationLocalization } from './useConversationLocalization';
import { useConversationInputExecution } from '../features/input-extensions';
import { createCommandCardControlPageOwner } from '../features/command-execution-presentation/orchestration/useCommandCardControl';
import type { ConversationVirtualizerCommands } from './conversationView/composables/useConversationScrollController';
import { useDecisionCardJump } from '../features/decision-cards/navigation';
import {
  SUBRUN_DETAIL_NAVIGATION_PORT_KEY,
  SubrunDetailFooterPanel,
  resolveSubrunDetailParentMessage,
  useSubrunDetailNavigation,
  type SubrunDetailReturnAnchor,
} from '../features/subrun-detail/navigation';

const props = withDefaults(defineProps<{
  messageEntryAnimation: MessageEntryAnimationPort;
  isTimelineCollapsed: boolean;
  isActive?: boolean;
  useOwnScrollViewport?: boolean;
  // 在某些视图下（如项目初始化），可以隐藏内置输入框，改由外层自行渲染
  inputPlaceholder?: string;
  inputVariant?: ConversationSurfaceVariant;
}>(), {
  isActive: true,
  useOwnScrollViewport: false,
  inputVariant: 'regular',
});

const { views, loadFailed } = useConversationViews();

// Stores
const assistantStore = useAssistantStore();
const messageWindowStore = useMessageWindowStore();
const notificationStore = useNotificationStore();
const { conversationMessage } = useConversationLocalization();
const commandCardControlPageOwner = createCommandCardControlPageOwner();

// 🆕 时间轴相关状态
const panelContentRef = ref<HTMLElement | null>(null); // 外层滚动容器
const footerRef = ref<HTMLElement | null>(null);
const overlayScrollHostRef = ref<HTMLElement | null>(null);
const conversationViewportRef = ref<HTMLElement | null>(null);
const overlayScrollViewportRef = ref<HTMLElement | null>(null);
const conversationScrollContainer = ref<HTMLElement | null>(null);
const timelinePositions = ref<PositionInfo[]>([]);
const conversationViewRef = ref<Pick<ConversationVirtualizerCommands, 'scrollToVisualTurn'> & {
  scrollToBottomManual: () => void;
  navigateToBottom: (signal: AbortSignal) => Promise<boolean>;
  scrollToMessage: (messageId: ConversationMessageId) => Promise<boolean>;
  locateDecisionCard: (decisionCardId: string, signal: AbortSignal) => Promise<boolean>;
} | null>(null);
const showScrollToBottomButton = ref(false);
useConversationComposerHeightReporting(footerRef);
const windowNavigation = useConversationWindowNavigation();
const isWindowNavigating = windowNavigation.isNavigating;
const {
  init: initOverlayScroll,
  scheduleUpdate: scheduleOverlayScrollUpdate,
  destroy: destroyOverlayScroll,
} = useOverlayScrollViewport({
  bindings: {
    hostRef: overlayScrollHostRef,
    viewportMountRef: conversationViewportRef,
    viewportRef: overlayScrollViewportRef,
  },
  options: {
    // 与独立 ConversationView 使用相同的尺寸测量节奏，覆盖外部滚动宿主。
    update: {
      debounce: {
        mutation: [0, 33],
        resize: [120, 360],
        event: [33, 99],
        env: [222, 666, true],
      },
    },
  },
});

// 计算属性
const { localNotices } = useClientNoticePresentation({
  conversationId: () => assistantStore.activeConversationId,
  messages: () => assistantStore.activeMessages,
  isActive: () => props.isActive,
});
const activeMessages = computed(() => [...assistantStore.activeMessages, ...localNotices.value]);
/**
 * ConversationHost 是导航身份的 owner。key 与显式 prop 保证旧 View 不会在会话切换后
 * 继续拿新 active id 发起异步读取；叶子工具卡只消费 View 提供的 render scope。
 */
const conversationRenderScopeId = computed(() => assistantStore.activeConversationId);
function findParentMessageElement(messageId: ConversationMessageId): HTMLElement | null {
  const candidates = panelContentRef.value?.querySelectorAll<HTMLElement>(
    '[data-conversation-message-id]',
  );
  return [...(candidates ?? [])].find(
    candidate => candidate.dataset.conversationMessageId === messageId,
  ) ?? null;
}

function captureSubrunReturnAnchor(parentMessageId: ConversationMessageId): SubrunDetailReturnAnchor {
  const element = findParentMessageElement(parentMessageId);
  const container = conversationScrollContainer.value;
  if (!element || !container) {
    throw new Error(`[SUBRUN_DETAIL_ANCHOR_MISSING] ${parentMessageId}`);
  }
  return {
    parentMessageId,
    offsetTop: element.getBoundingClientRect().top - container.getBoundingClientRect().top,
  };
}

async function restoreSubrunReturnAnchor(anchor: SubrunDetailReturnAnchor): Promise<void> {
  await syncConversationScrollContainer();
  const didScroll = await conversationViewRef.value?.scrollToMessage(anchor.parentMessageId);
  if (!didScroll) {
    throw new Error(`[SUBRUN_DETAIL_ANCHOR_NOT_IN_WINDOW] ${anchor.parentMessageId}`);
  }
  await nextTick();
  const element = findParentMessageElement(anchor.parentMessageId);
  const container = conversationScrollContainer.value;
  if (!element || !container) {
    throw new Error(`[SUBRUN_DETAIL_ANCHOR_NOT_MOUNTED] ${anchor.parentMessageId}`);
  }
  const currentOffset = element.getBoundingClientRect().top - container.getBoundingClientRect().top;
  container.scrollTop += currentOffset - anchor.offsetTop;
}

const subrunDetailNavigation = useSubrunDetailNavigation({
  conversationId: conversationRenderScopeId,
  captureAnchor: captureSubrunReturnAnchor,
  restoreAnchor: restoreSubrunReturnAnchor,
});
const subrunDetailScope = subrunDetailNavigation.scope;
const subrunDetailParentMessage = computed(() => {
  const scope = subrunDetailScope.value;
  if (!scope) return null;
  return resolveSubrunDetailParentMessage({
    messages: activeMessages.value,
    parentMessageId: scope.parentMessageId,
    parentToolCallId: scope.parentToolCallId,
  });
});
provide(SUBRUN_DETAIL_NAVIGATION_PORT_KEY, subrunDetailNavigation.port);
const contentPhase = useConversationContentPhaseSelector();
const isHistoryReplayLoading = computed(() => isConversationHistoryPendingPhase(contentPhase.value));
const messageWindowLoadingMode = computed(() => (
  messageWindowStore.conversationId === assistantStore.activeConversationId ? messageWindowStore.loadingMode : null
));
const isComposerLocked = computed(() => loadFailed.value
  || isConversationComposerLockedPhase(contentPhase.value)
  || messageWindowLoadingMode.value === 'reconcile');
const inputExecution = useConversationInputExecution({
  isBusy: () => assistantStore.isBusy,
  isLoading: () => assistantStore.isLoading,
  isStreaming: () => assistantStore.isStreaming,
  cancel: () => cancelAssistantActivity(),
});
const isLoading = inputExecution.isLoading;
const isStreaming = inputExecution.isStreaming;
const isConversationViewActive = computed(() => props.isActive);
const messageWindowHasMoreBefore = computed(() => (
  messageWindowStore.conversationId === assistantStore.activeConversationId && messageWindowStore.hasMoreBefore
));
const messageWindowLeadingTurn = computed(() => (
  messageWindowStore.conversationId === assistantStore.activeConversationId ? messageWindowStore.leadingTurn : null
));
const messageWindowFoldableTurnIds = computed(() => (
  messageWindowStore.conversationId === assistantStore.activeConversationId ? messageWindowStore.foldableTurnIds : []
));
const messageWindowTurnAgents = computed(() => (
  messageWindowStore.conversationId === assistantStore.activeConversationId ? messageWindowStore.turnAgents : []
));
const messageWindowHasMoreAfter = computed(() => (
  messageWindowStore.conversationId === assistantStore.activeConversationId && messageWindowStore.hasMoreAfter
));
const messageWindowStatus = computed(() => messageWindowStore.status);
const { markers: timelineMarkers, status: timelineIndexStatus } = useTimelineTurnIndex({
  conversationId: computed(() => assistantStore.activeConversationId),
  messages: activeMessages,
  isStreaming,
  windowConversationId: computed(() => messageWindowStore.conversationId),
  windowStatus: messageWindowStatus,
  windowRevision: computed(() => messageWindowStore.revision),
});
watch(timelineIndexStatus, (status, previousStatus) => {
  if (status === 'error' && previousStatus !== 'error') {
    notificationStore.show(
      conversationMessage('conversation.timeline.loadFailed'),
      'error',
    );
  }
});
const hasTimelineMessages = computed(() => timelineMarkers.value.length > 0);
// 时间轴展开时占着右侧一条，样式据此让底部浮动按钮避开它。
const isTimelineExpanded = computed(() => (
  !props.isTimelineCollapsed && hasTimelineMessages.value && !subrunDetailScope.value
));
const conversationContentState = computed(() => (
  subrunDetailScope.value
    ? 'filled'
    : (contentPhase.value === 'draft' || contentPhase.value === 'ready-empty' ? 'empty' : 'filled')
));

const handleNavigateToVisualTurn = async (marker: TimelineMarker): Promise<void> => {
  const conversationId = assistantStore.activeConversationId;
  if (!conversationId || !conversationViewRef.value) return;
  try {
    await windowNavigation.run(async signal => {
      await navigateToTimelineVisualTurn(conversationId, marker, {
        signal,
        scrollToVisualTurn: visualTurnId => (
          conversationViewRef.value?.scrollToVisualTurn(visualTurnId, signal)
          ?? Promise.resolve(false)
        ),
        waitForVisualTurnMounted: visualTurnId => waitForTimelineVisualTurnMounted(
          timelinePositions,
          visualTurnId,
          signal,
        ),
      });
    });
  } catch (caught) {
    if (isTimelineNavigationAbortError(caught)) return;
    console.error('[TimelineNavigation] Failed to navigate to turn:', caught);
  }
};

/**
 * @description
 * 统一承接 ConversationView 上报的轮次位置，再显式传给 TimelineNav。
 * 这样数据流始终经过共同父组件，避免兄弟组件之间错误使用 provide/inject。
 */
const handleTimelinePositionsChange = (positions: PositionInfo[]) => {
  timelinePositions.value = positions;
};

const handleScrollToBottomVisibilityChange = (show: boolean) => {
  showScrollToBottomButton.value = show;
};

const handleScrollToBottomClick = async () => {
  const conversationId = assistantStore.activeConversationId;
  const view = conversationViewRef.value;
  if (!conversationId || !view) return;
  try {
    await windowNavigation.run(async signal => {
      const status = await ensureHistoryWindowTailForBottom(conversationId, undefined, { signal });
      if (signal.aborted || (status !== 'current' && status !== 'reloaded')) return;
      await view.navigateToBottom(signal);
    });
  } catch (caught) {
    if (isTimelineNavigationAbortError(caught)) return;
    console.error('[ConversationNavigation] Failed to return to bottom:', caught);
  }
};

const handleUserMessageCommitted = (): void => {
  conversationViewRef.value?.scrollToBottomManual();
};

useDecisionCardJump({
  isActive: () => props.isActive,
  conversationId: () => conversationRenderScopeId.value ?? null,
  contentPhase: () => (loadFailed.value ? 'history-unavailable' : contentPhase.value),
  hasSubrunDetail: () => subrunDetailScope.value !== null,
  closeSubrunDetail: () => subrunDetailNavigation.reset(),
  getLocator: () => conversationViewRef.value?.locateDecisionCard ?? null,
  runNavigation: navigate => windowNavigation.run(navigate),
  cancelNavigation: signal => windowNavigation.cancel(signal),
  containerElement: () => panelContentRef.value,
});

const handleLoadBeforeRequested = async (request: LoadBeforeRequest) => {
  const conversationId = assistantStore.activeConversationId;
  if (!conversationId || isWindowNavigating.value) return;
  await loadHistoryWindowBefore(conversationId, request);
};

const handleLoadAfterRequested = async () => {
  const conversationId = assistantStore.activeConversationId;
  if (!conversationId || isWindowNavigating.value) return;
  await loadHistoryWindowAfter(conversationId);
};


const syncConversationScrollContainer = async () => {
  await nextTick();

  if (!panelContentRef.value) {
    conversationScrollContainer.value = null;
    return;
  }

  const conversationViewEl = panelContentRef.value.querySelector('.conversation-view');
  if (!(conversationViewEl instanceof HTMLElement)) {
    conversationScrollContainer.value = null;
    return;
  }

  conversationScrollContainer.value = resolveScrollContainer(conversationViewEl);
};

const syncOverlayScrollViewport = async () => {
  await nextTick();

  if (!props.useOwnScrollViewport || !props.isActive) {
    destroyOverlayScroll();
    return;
  }

  initOverlayScroll();
};

// 生命周期
onMounted(async () => {
  await syncOverlayScrollViewport();
  await syncConversationScrollContainer();
});

watch(
  () => [
    assistantStore.activeConversationId,
    views.value,
    activeMessages.value.length,
    props.isActive,
    props.useOwnScrollViewport,
    subrunDetailScope.value,
  ] as const,
  async () => {
    await syncOverlayScrollViewport();
    if (props.useOwnScrollViewport) {
      scheduleOverlayScrollUpdate();
    }
    void syncConversationScrollContainer();
  },
  { flush: 'post' }
);

watch(
  () => assistantStore.activeConversationId,
  () => {
    windowNavigation.cancel();
    timelinePositions.value = [];
  },
  { immediate: true }
);

watch(
  () => [assistantStore.activeConversationId, props.isActive] as const,
  ([conversationId, isActive]) => {
    if (isActive && conversationId) {
      void commandCardControlPageOwner.ensure(conversationId);
      return;
    }
    commandCardControlPageOwner.release();
  },
  { immediate: true },
);

watch(
  () => props.isActive,
  (isActive) => {
    if (isActive) return;
    windowNavigation.cancel();
    subrunDetailNavigation.reset();
    // 侧栏重开后必须等待新实例测量，不能短暂复用隐藏前的视图派生状态。
    conversationScrollContainer.value = null;
    timelinePositions.value = [];
    showScrollToBottomButton.value = false;
  },
);

onBeforeUnmount(() => {
  // detail scope 进入 feature store 后不再随组件实例自然销毁；Host 卸载必须显式结束当前子 surface，
  // 保持“交换 pane 等价于关闭详情”的既有生命周期语义，也避免应用 Header 残留子标题。
  subrunDetailNavigation.reset();
  commandCardControlPageOwner.release();
  windowNavigation.cancel();
});
</script>

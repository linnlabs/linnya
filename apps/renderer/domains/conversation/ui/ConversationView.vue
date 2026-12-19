<!-- apps/renderer/features/AiAssistant/ui/ConversationView.vue -->
<template>
  <div
    class="conversation-view-wrapper"
    ref="conversationWrapperRef"
    :class="{
      'timeline-expanded': !isTimelineCollapsed,
      'is-history-loading': isHistoryReplayPending,
    }"
    :data-overlay-scroll-theme="useOverlayScrollViewport ? 'linnya' : undefined"
    :data-overlay-scroll-visibility="useOverlayScrollViewport ? 'strict-hover' : undefined"
  >
    <div class="conversation-view" ref="conversationRef">
      <div class="conversation-content">
        <ConversationHistorySkeleton v-if="isHistoryReplayLoadingState" />

        <!-- 后端没能重建这段对话的历史：本次运行读不到，替代骨架说明原因 -->
        <MessageWindowUnavailable v-else-if="isHistoryUnavailableState" />

        <!-- 空状态 -->
        <ConversationEmptyState v-else-if="shouldShowEmptyState" />

        <!-- 消息列表 -->
        <div v-else ref="messagesContainerRef" class="messages-container">
          <div
            ref="streamingContentRef"
            class="conversation-streaming-content"
          >
            <VirtualConversationCanvas
              :items="displayRows"
              :messages="messages"
              :virtual-rows="virtualRows"
              :total-height="virtualTotalHeight"
              :scroll-margin="virtualScrollMargin"
              :timeline-positions="virtualTimelinePositions"
              :measure-element="measureVirtualElement"
              :active-run-ids="assistantStore.activeConversationRunIds"
              :trailing-status="runStatusRow"
              @layout-change="handleVirtualTurnLayoutChange"
              @edit-message="handleEditMessage"
              @regenerate-response="handleRegenerateResponse"
              @toggle-work-fold="handleToggleWorkFold"
            />
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import ConversationHistorySkeleton from './conversationView/components/ConversationHistorySkeleton.vue';
import { computed, ref, provide, onMounted, onBeforeUnmount, watch, nextTick } from 'vue';
import {
  useOverlayScrollViewport as useSharedOverlayScrollViewport,
} from '@linnya/renderer-ui/scroll';
import { useAssistantStore } from '../store/assistantStore';
import { useConversationContentPhaseSelector } from '../store/conversationContentPhaseSelector';
import { useChatFlowOrchestrator } from '../services/orchestration/chatFlowOrchestrator';
import ConversationEmptyState from './components/ConversationEmptyState.vue';
import MessageWindowUnavailable from '../message-window/ui/MessageWindowUnavailable.vue';
import type { BaseMessage } from '../types';
import type {
  EditUserMessageCommand,
  RegenerateUserMessageCommand,
} from '../definitions/userMessageContent';
import type { MessageWindowLoadMode, MessageWindowStatus } from '../message-window';
import { useConversationScrollController } from './conversationView/composables/useConversationScrollController';
import { useConversationTimelinePositions } from './conversationView/composables/useConversationTimelinePositions';
import { useStreamingScrollGlide } from './conversationView/composables/useStreamingScrollGlide';
import { useAppendOnlyConversationVisualRows } from './conversationView/composables/useAppendOnlyConversationVisualRows';
import { useMessageEntryAnimation } from './conversationView/composables/useMessageEntryAnimation';
import { useTimelineLayoutReserveAnimation } from './conversationView/composables/useTimelineLayoutReserveAnimation';
import { useSettledConversationContentWidth } from './conversationView/composables/useSettledConversationContentWidth';
import VirtualConversationCanvas from './conversationView/components/VirtualConversationCanvas.vue';
import { cloneEstimationRegistry } from './conversationView/utils/estimationRegistry';
import { useTanstackConversationVirtualizer } from './conversationView/composables/useTanstackConversationVirtualizer';
import { useConversationVirtualizerGeometry } from './conversationView/composables/useConversationVirtualizerGeometry';
import { useConversationFooterMaskLayout } from './conversationView/composables/useConversationFooterMaskLayout';
import type { PositionInfo } from './components/timeline/composables/useTimelinePositions';
import { hasRenderableConversationMessages } from '../functions/renderableConversationMessage';
import { isConversationHistoryPendingPhase } from '../functions/conversationContentPhase';
import {
  resolveLoadBeforeRequest,
  shouldTriggerLoadAfter,
  type LoadBeforeRequest,
} from './conversationView/functions/historyBackfillPolicy';
import { MESSAGE_ENTRY_ANIMATION_PORT_KEY } from '../definitions/messageEntryAnimation';
import { CONVERSATION_RENDER_SCOPE_KEY } from '../definitions/conversationRenderScope';
import { CONVERSATION_RENDER_SCHEDULING_PORT_KEY } from '../definitions/conversationRenderScheduling';
import type { ConversationUiWindowLeadingTurn, ConversationVisualTurnId } from '@app/schemas';
import { useRunStatusRow } from '../shared/execution-presentation';
import { useTurnWorkFoldRows } from '../features/turn-work-fold';
import { useDecisionCardRows } from '../features/decision-cards';
import {
  findDecisionCardElement,
  findDecisionCardRowIndex,
  isJumpableDecisionCard,
  type DecisionCardLocateResult,
} from '../features/decision-cards/navigation';
import { readToolMessageActivity, readToolMessageStatusFacts } from './tools/registry';

/**
 * 功能 (What): 对话视图组件，展示AI助手的对话消息列表，支持流式传输状态管理
 * 输入 (Input): messages - 消息数组，isLoading - 加载状态，isStreaming - 流式传输状态
 * 输出 (Output): 渲染包含消息列表的对话界面
 * 副作用 (Side-effects): 自动滚动到底部，提供消息列表给子组件, 处理消息的编辑和重新生成
 */

// Props
interface Props {
  conversationId: string;
  messages?: BaseMessage[];
  isLoading?: boolean;
  isTimelineCollapsed?: boolean;
  isHistoryReplayLoading?: boolean;
  useOverlayScrollViewport?: boolean;
  hasMoreBefore?: boolean;
  hasMoreAfter?: boolean;
  /** 历史窗口第一行之前最近的一轮；窗口从一轮中段开始时，折叠按它的结算收起开头那些行。 */
  leadingTurn?: ConversationUiWindowLeadingTurn | null;
  /** 后端判定可收起的轮次；没点开的那些，过程行不在历史窗口里。 */
  foldableTurnIds?: readonly string[];
  messageWindowStatus?: MessageWindowStatus;
  messageWindowLoadingMode?: MessageWindowLoadMode | null;
  isWindowNavigating?: boolean;
}

const props = withDefaults(defineProps<Props>(), {
  messages: () => [],
  isLoading: false,
  isTimelineCollapsed: true,
  isHistoryReplayLoading: false,
  useOverlayScrollViewport: false,
  hasMoreBefore: false,
  hasMoreAfter: false,
  leadingTurn: null,
  foldableTurnIds: () => [],
  messageWindowStatus: 'idle',
  messageWindowLoadingMode: null,
  isWindowNavigating: false,
});

const emit = defineEmits<{
  'timeline-positions-change': [positions: PositionInfo[]];
  'scroll-to-bottom-visibility-change': [show: boolean];
  'load-before-requested': [request: LoadBeforeRequest];
  'load-after-requested': [];
}>();

// Store
const assistantStore = useAssistantStore();
const conversationIsStreaming = computed(() => assistantStore.activeConversationIsStreaming);

// Host 以 conversationId 作为本组件 key；这里发布本次挂载的不可变消息窗口身份。
provide(CONVERSATION_RENDER_SCOPE_KEY, Object.freeze({ conversationId: props.conversationId }));

// 提供消息列表给子组件（用于ThoughtMessage判断思考是否完成）
provide('conversationMessages', () => props.messages);

// Refs：在默认情况下，使用内部 .conversation-view 作为滚动容器。
const conversationWrapperRef = ref<HTMLElement | null>(null);
const conversationRef = ref<HTMLElement>();
const messagesContainerRef = ref<HTMLElement | null>(null);
const streamingContentRef = ref<HTMLElement | null>(null);
const virtualScrollElementRef = ref<HTMLElement | null>(null);
const conversationOverlayViewportMountRef = ref<HTMLElement | null>(null);
const conversationOverlayViewportRef = ref<HTMLElement | null>(null);
useTimelineLayoutReserveAnimation({
  conversationRef,
  isTimelineCollapsed: () => props.isTimelineCollapsed,
});

const {
  init: initOverlayScroll,
  scheduleUpdate: scheduleOverlayScrollUpdate,
  destroy: destroyOverlayScroll,
} = useSharedOverlayScrollViewport({
  bindings: {
    hostRef: conversationWrapperRef,
    viewportMountRef: conversationOverlayViewportMountRef,
    viewportRef: conversationOverlayViewportRef,
  },
  options: {
    // 消息列宽度运动时不逐帧切换 overflow 并读取全树样式；内容变更仍走独立更新通道。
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
// 时间轴位置上报（解耦：只提供测量函数，触发时机交给滚动/DOM 监听）
const { updateTurnPositionsToTimeline } = useConversationTimelinePositions(
  (positions) => {
    emit('timeline-positions-change', positions);
  }
);

// 计算属性
const messages = computed(() => {
  // 直接使用 props 传入的消息（不要在这里做副作用/过滤，保持单一职责）
  return props.messages;
});

const { port: messageEntryAnimationPort } = useMessageEntryAnimation({
  conversationId: computed(() => props.conversationId),
  messages,
});

provide(MESSAGE_ENTRY_ANIMATION_PORT_KEY, messageEntryAnimationPort);

const estimationRegistry = cloneEstimationRegistry();
const resetKey = computed(() => props.conversationId);
const {
  committedWidthPx: committedContentWidthPx,
  isChanging: isContentWidthChanging,
} = useSettledConversationContentWidth({
  contentColumnRef: messagesContainerRef,
  resetKey,
});
provide(CONVERSATION_RENDER_SCHEDULING_PORT_KEY, Object.freeze({
  isContentWidthChanging: () => isContentWidthChanging.value,
}));

const syncOverlayScrollViewport = (): void => {
  conversationOverlayViewportMountRef.value = conversationRef.value ?? null;

  if (!props.useOverlayScrollViewport) {
    destroyOverlayScroll();
    return;
  }

  initOverlayScroll();
};

const scheduleOverlayScrollUpdateIfNeeded = (): void => {
  if (!props.useOverlayScrollViewport) return;
  scheduleOverlayScrollUpdate();
};

const { visualRows } = useAppendOnlyConversationVisualRows({
  messages,
  resetKey,
  widthPx: committedContentWidthPx,
  estimationRegistry,
});

// 终态折叠只改变主时间线展示哪些行；消息投影、timeline 索引与 Subrun 详情都不受影响。
const turnWorkFold = useTurnWorkFoldRows({
  conversationId: () => props.conversationId,
  rows: visualRows,
  leadingTurn: () => props.leadingTurn,
  foldableTurnIds: () => props.foldableTurnIds,
  foldRowEstimatedHeight: () => estimationRegistry.message.min,
  isDeliverableTool: message => readToolMessageActivity(message) === 'image',
});
const decisionCards = useDecisionCardRows({
  conversationId: () => props.conversationId,
  rows: turnWorkFold.rows,
});
const displayRows = decisionCards.rows;
const handleToggleWorkFold = (rootUserMessageId: string): Promise<void> => {
  holdReadingPosition();
  return turnWorkFold.toggle(rootUserMessageId);
};
// 用户消息在行里时折叠行排在它后面；第一行就是收起的折叠行，说明这一轮的用户消息还在窗口之前。
const leadingRowsCollapsed = computed(() => {
  const first = displayRows.value[0];
  return first?.kind === 'turn-work-fold' && !first.fold.expanded;
});

const hasRenderableSourceMessages = computed(() => {
  return hasRenderableConversationMessages(messages.value);
});

const contentPhase = useConversationContentPhaseSelector({
  isHistoryReplayLoading: computed(() => props.isHistoryReplayLoading),
  hasRenderableSourceMessages,
  hasRenderableItems: computed(() => visualRows.value.length > 0),
});

const isHistoryReplayPending = computed(() => isConversationHistoryPendingPhase(contentPhase.value));
const isHistoryReplayLoadingState = computed(() => contentPhase.value === 'history-loading');
const isHistoryUnavailableState = computed(() => contentPhase.value === 'history-unavailable');
const shouldShowEmptyState = computed(() => {
  return contentPhase.value === 'draft' || contentPhase.value === 'ready-empty';
});

const {
  scrollMargin: virtualScrollMargin,
  scrollEndThreshold,
  updateGeometry,
} = useConversationVirtualizerGeometry({
  conversationRef,
  listStartRef: messagesContainerRef,
  scrollElementRef: virtualScrollElementRef,
  resetKey,
});

// 控制器只发布产品滚动意图；滚动、prepend 锚定和尺寸修正统一由 TanStack 执行。
const {
  mode: scrollMode,
  showScrollToBottomBtn,
  scrollToBottomManual,
  navigateToBottom,
  scrollToVisualTurn,
  scrollToDecisionCard,
  isUserScrollGestureActive,
  settleContentFitsViewport,
  holdReadingPosition,
} = useConversationScrollController({
  conversationRef,
  scrollContainerRef: virtualScrollElementRef,
  messages,
  initialRenderableContentKey: computed(() => {
    if (contentPhase.value !== 'ready') return null;
    const conversationId = props.conversationId;
    const lastItem = visualRows.value[visualRows.value.length - 1];
    return conversationId && lastItem ? `${conversationId}:${lastItem.key}` : null;
  }),
  scrollEndThreshold,
  resetKey,
  virtualizer: {
    scrollToEnd: () => virtualizer.scrollToEnd(),
    scrollToEndAndWait: signal => virtualizer.scrollToEndAndWait(signal),
    scrollToVisualTurn: (visualTurnId, signal) => (
      virtualizer.scrollToVisualTurn(visualTurnId, signal)
    ),
    hasDecisionCardRow: decisionCardId => virtualizer.hasDecisionCardRow(decisionCardId),
    isDecisionCardVisible: decisionCardId => virtualizer.isDecisionCardVisible(decisionCardId),
    scrollToDecisionCard: (decisionCardId, signal) => (
      virtualizer.scrollToDecisionCard(decisionCardId, signal)
    ),
  },
  onDomMutated: () => {
    scheduleOverlayScrollUpdateIfNeeded();
    updateFooterMaskLayout();
    updateGeometry();
  },
});

const chatFlowOrchestrator = useChatFlowOrchestrator({
  onUserMessageCommitted: scrollToBottomManual,
});

// 外层是测量原点；内层只负责视觉位移，滚动提交时同步补偿，不能监听 scroll 后补。
const streamingScrollGlide = useStreamingScrollGlide({
  scrollElement: virtualScrollElementRef,
  contentElement: streamingContentRef,
  isActive: () => scrollMode.value === 'follow-bottom' && !isContentWidthChanging.value,
  isStreaming: () => conversationIsStreaming.value,
  isUserGestureActive: isUserScrollGestureActive,
});

const virtualizer = useTanstackConversationVirtualizer({
  items: displayRows,
  enabled: computed(() => true),
  isStreaming: conversationIsStreaming,
  scrollMode,
  scrollElement: virtualScrollElementRef,
  scrollMargin: computed(() => virtualScrollMargin.value),
  scrollEndThreshold: computed(() => scrollEndThreshold.value),
  estimationWidthPx: committedContentWidthPx,
  onScrollApplied: streamingScrollGlide.onScrollApplied,
});

const {
  virtualRows,
  totalHeight: virtualTotalHeight,
  scrollOffset: virtualScrollOffset,
  viewportHeight: virtualViewportHeight,
  timelinePositions: virtualTimelinePositions,
  measureElement: measureVirtualElement,
} = virtualizer;

onMounted(() => {
  syncOverlayScrollViewport();
});

onBeforeUnmount(() => {
  destroyOverlayScroll();
});

const handleVirtualTurnLayoutChange = (
  positions: Array<{
    visualTurnId: ConversationVisualTurnId;
    top: number;
    height: number;
    measured: boolean;
  }>
) => {
  updateTurnPositionsToTimeline(positions);
};

const footerMaskLayoutWatchKey = computed(() => {
  const list = messages.value;
  const last = list.length > 0 ? list[list.length - 1] : undefined;
  return [
    props.conversationId,
    String(displayRows.value.length),
    String(list.length),
    last?.id ?? '',
    conversationIsStreaming.value ? 'streaming' : 'settled',
  ].join(':');
});

const { updateLayout: updateFooterMaskLayout } = useConversationFooterMaskLayout({
  conversationRef,
  resetKey: computed(() => props.conversationId),
  watchKey: footerMaskLayoutWatchKey,
});

watch(
  () => [props.useOverlayScrollViewport, props.conversationId, displayRows.value.length] as const,
  () => {
    syncOverlayScrollViewport();
    scheduleOverlayScrollUpdateIfNeeded();
  },
  { flush: 'post' },
);

watch(
  // 窗口正在重读时行数只是过渡状态（收起后过程行先隐去、后面的轮次还没读回来），等它读完再判断。
  () => props.messageWindowStatus === 'ready'
    && virtualViewportHeight.value > 0 && virtualTotalHeight.value <= virtualViewportHeight.value,
  (contentFits) => {
    if (contentFits) settleContentFitsViewport();
  },
  { flush: 'post' },
);

watch(
  showScrollToBottomBtn,
  (show) => {
    emit('scroll-to-bottom-visibility-change', show);
  },
  { immediate: true },
);

watch(
  () => [
    virtualScrollOffset.value,
    virtualViewportHeight.value,
    virtualTotalHeight.value,
    scrollMode.value,
    props.hasMoreBefore,
    props.hasMoreAfter,
    props.messageWindowStatus,
    props.messageWindowLoadingMode,
    props.isWindowNavigating,
    leadingRowsCollapsed.value,
  ] as const,
  ([
    nextScrollTop,
    nextViewportHeight,
    nextScrollHeight,
    nextScrollMode,
    nextHasMoreBefore,
    nextHasMoreAfter,
    nextWindowStatus,
    nextLoadingMode,
    nextIsNavigating,
    nextLeadingRowsCollapsed,
  ]) => {
    const baseInput = {
      scrollTop: nextScrollTop,
      viewportHeight: nextViewportHeight,
      scrollHeight: nextScrollHeight,
      scrollMode: nextScrollMode,
      windowStatus: nextWindowStatus,
      loadingMode: nextLoadingMode,
      isNavigating: nextIsNavigating,
    };

    const loadBeforeRequest = resolveLoadBeforeRequest({
      ...baseInput,
      hasMoreBefore: nextHasMoreBefore,
      leadingRowsCollapsed: nextLeadingRowsCollapsed,
    });
    if (loadBeforeRequest) emit('load-before-requested', loadBeforeRequest);

    if (shouldTriggerLoadAfter({
      ...baseInput,
      hasMoreAfter: nextHasMoreAfter,
    })) {
      emit('load-after-requested');
    }
  },
  { flush: 'post' },
);

/** 返回详情时先用正式 message identity 找到所属 visual turn，再等待目标行挂载。 */
const scrollToMessage = async (messageId: string): Promise<boolean> => {
  const row = visualRows.value.find(candidate => candidate.payload.id === messageId);
  if (!row) return false;
  const didScroll = await scrollToVisualTurn(row.visualTurnId);
  if (!didScroll) return false;
  await nextTick();
  return true;
};

/** 等决策卡列表就绪后定位到目标卡；已撤回、替换、删除或不在当前历史窗口里时停在原位。 */
const locateDecisionCard = async (
  decisionCardId: string,
  signal: AbortSignal,
): Promise<DecisionCardLocateResult> => {
  const cards = await decisionCards.ensureCardsForJump(decisionCardId, signal);
  if (signal.aborted) return 'aborted';

  const targetCard = cards.find(card => card.id === decisionCardId);
  if (!targetCard || !isJumpableDecisionCard(targetCard)) {
    return 'ineligible';
  }

  // 等卡片写入 store 后 displayRows 与虚拟器选项完成同步。
  await nextTick();
  if (signal.aborted) return 'aborted';

  if (findDecisionCardRowIndex(displayRows.value, decisionCardId) < 0) {
    return 'not-in-window';
  }

  return scrollToDecisionCard(decisionCardId, signal);
};

const readDecisionCardElement = (decisionCardId: string): HTMLElement | null => {
  const root = virtualScrollElementRef.value ?? conversationRef.value;
  return root ? findDecisionCardElement(root, decisionCardId) : null;
};

defineExpose({
  scrollToBottomManual,
  navigateToBottom,
  scrollToMessage,
  scrollToVisualTurn,
  locateDecisionCard,
  readDecisionCardElement,
});

// 底部常驻状态行：整轮运行（含等回答、等批准、已暂停）都显示在做什么与已用时长。
const runStatusRow = useRunStatusRow({
  conversationId: () => props.conversationId,
  messages: () => messages.value,
  resolveToolStatus: readToolMessageStatusFacts,
});

/**
 * @description
 * 功能 (What): 处理用户消息原地编辑后的保存操作。
 *              它会更新指定消息的内容，然后截断该消息之后的所有对话，
 *              并触发AI重新生成回答。
 *
 * 输入 (Input): command - 只包含消息 ID 与替换文本的编辑命令。
 *
 * 副作用 (Side-effects): 调用 chat orchestration，由它统一同步投影并发起新请求。
 */
const handleEditMessage = (command: EditUserMessageCommand) => {
  chatFlowOrchestrator.editAndResendMessage(command);
};

/**
 * @description
 * 功能 (What): 处理重新生成AI回答的请求。它会移除当前轮次中除了用户第一条消息外的所有消息，
 *              然后以该用户消息为提示，重新调用AI服务生成新的回答。
 * 
 * 输入 (Input): command - 只包含目标用户消息 ID 的重新生成命令。
 * 
 * 输出 (Output): 无
 * 
 * 副作用 (Side-effects): 调用 chat orchestration 发起重新生成。
 */
const handleRegenerateResponse = (command: RegenerateUserMessageCommand) => {
  chatFlowOrchestrator.regenerateResponseForMessage(command);
};

</script>

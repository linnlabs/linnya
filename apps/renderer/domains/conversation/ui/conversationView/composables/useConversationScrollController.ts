import { useFrameBatch } from '@linnya/renderer-ui';
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue';
import type { ComputedRef, Ref } from 'vue';
import type { BaseMessage } from '../../../types';
import { readBottomDistance, type ConversationScrollMode } from '../functions/scrollPositionController';
import { resolveScrollContainer } from '../utils/resolveScrollContainer';
import { useUserScrollGesture } from './useUserScrollGesture';
import type { ConversationVisualTurnId } from '@app/schemas';
import type { DecisionCardScrollResult } from '../../../features/decision-cards/navigation';

const SCROLL_TO_BOTTOM_BUTTON_THRESHOLD_PX = 200;

export interface ConversationVirtualizerCommands {
  readonly scrollToEnd: () => void;
  readonly scrollToEndAndWait: (signal: AbortSignal) => Promise<boolean>;
  readonly scrollToVisualTurn: (
    visualTurnId: ConversationVisualTurnId,
    signal?: AbortSignal,
  ) => Promise<boolean>;
  readonly hasDecisionCardRow: (decisionCardId: string) => boolean;
  readonly isDecisionCardVisible: (decisionCardId: string) => boolean;
  readonly scrollToDecisionCard: (
    decisionCardId: string,
    signal?: AbortSignal,
  ) => Promise<DecisionCardScrollResult>;
}

export function useConversationScrollController(params: {
  readonly conversationRef: Ref<HTMLElement | undefined>;
  readonly scrollContainerRef: Ref<HTMLElement | null | undefined>;
  readonly messages: ComputedRef<BaseMessage[]>;
  readonly initialRenderableContentKey: ComputedRef<string | null>;
  readonly scrollEndThreshold: Ref<number>;
  readonly resetKey: ComputedRef<string>;
  readonly virtualizer: ConversationVirtualizerCommands;
  readonly onDomMutated?: () => void;
}) {
  const mode = ref<ConversationScrollMode>('follow-bottom');
  const showScrollToBottomBtn = ref(false);
  let domObserver: MutationObserver | null = null;
  let initialEndPending = true;
  let scrollIntentRevision = 0;
  let pendingScrollToBottomRevision: number | null = null;
  const { isGestureActive: isUserScrollGestureActive } = useUserScrollGesture(
    params.scrollContainerRef,
  );

  const cancelPendingInitialEnd = (): void => {
    initialEndPending = false;
    scrollIntentRevision += 1;
    pendingScrollToBottomRevision = null;
  };

  const syncScrollToBottomButton = (element: HTMLElement): number => {
    const distanceFromBottom = readBottomDistance({
      scrollTop: element.scrollTop,
      scrollHeight: element.scrollHeight,
      clientHeight: element.clientHeight,
    });
    showScrollToBottomBtn.value = distanceFromBottom > SCROLL_TO_BOTTOM_BUTTON_THRESHOLD_PX;
    return distanceFromBottom;
  };

  const syncViewport = (element: HTMLElement): void => {
    const distanceFromBottom = syncScrollToBottomButton(element);

    if (distanceFromBottom <= params.scrollEndThreshold.value) {
      mode.value = 'follow-bottom';
      return;
    }

    if (isUserScrollGestureActive()) {
      mode.value = 'anchored';
    }
  };

  const handleScroll = (): void => {
    const element = params.scrollContainerRef.value;
    if (element) syncViewport(element);
  };

  const scrollToBottom = (): void => {
    const revision = ++scrollIntentRevision;
    pendingScrollToBottomRevision = revision;
    mode.value = 'follow-bottom';
    void nextTick(() => {
      if (pendingScrollToBottomRevision === revision) {
        pendingScrollToBottomRevision = null;
      }
      // 显式定位（时间轴、决策卡、展开过程等）在排队期间接管时，不再被旧的初始落底拉回底部。
      if (revision !== scrollIntentRevision || mode.value !== 'follow-bottom') return;
      params.virtualizer.scrollToEnd();
    });
  };

  const applyInitialEndIntentIfReady = (): void => {
    if (!initialEndPending || params.initialRenderableContentKey.value === null) return;
    initialEndPending = false;
    scrollToBottom();
  };

  const scrollToVisualTurn = (
    visualTurnId: ConversationVisualTurnId,
    signal?: AbortSignal,
  ): Promise<boolean> => {
    cancelPendingInitialEnd();
    mode.value = 'free';
    return params.virtualizer.scrollToVisualTurn(visualTurnId, signal);
  };

  const scrollToDecisionCard = async (
    decisionCardId: string,
    signal?: AbortSignal,
  ): Promise<DecisionCardScrollResult> => {
    if (!params.virtualizer.hasDecisionCardRow(decisionCardId)) {
      return 'not-found';
    }
    const hadPendingInitialEnd = initialEndPending || pendingScrollToBottomRevision !== null;
    if (params.virtualizer.isDecisionCardVisible(decisionCardId)) {
      if (hadPendingInitialEnd) {
        cancelPendingInitialEnd();
        const element = params.scrollContainerRef.value;
        if (element && readBottomDistance({
          scrollTop: element.scrollTop,
          scrollHeight: element.scrollHeight,
          clientHeight: element.clientHeight,
        }) > params.scrollEndThreshold.value) {
          mode.value = 'free';
        }
      }
      return 'already-visible';
    }
    cancelPendingInitialEnd();
    mode.value = 'free';
    return params.virtualizer.scrollToDecisionCard(decisionCardId, signal);
  };

  const domMutation = useFrameBatch(() => {
    params.onDomMutated?.();
    // 停在阅读位置时，内容可能在视口不动的情况下变长（点开一轮几百步的过程、下方轮次追加），
    // 没有滚动事件，按钮只能在内容变化后重算。只更新按钮、不改滚动意图：点开前“不足一屏、在底部”
    // 若被当成跟随底部，展开的过程会把视口带到末尾。跟随底部时内容会被带到底部，按钮仍由滚动事件决定，
    // 免得追加与贴底之间的那一帧闪出按钮。
    const element = params.scrollContainerRef.value;
    if (element && mode.value !== 'follow-bottom') syncScrollToBottomButton(element);
  });

  onMounted(() => {
    const root = params.conversationRef.value;
    const element = root ? resolveScrollContainer(root) : undefined;
    if (!element) return;

    params.scrollContainerRef.value = element;
    syncViewport(element);
    element.addEventListener('scroll', handleScroll, { passive: true });

    domObserver = new MutationObserver(domMutation.request);
    domObserver.observe(element, { childList: true, subtree: true, characterData: true });

    applyInitialEndIntentIfReady();
    void nextTick(() => params.onDomMutated?.());
  });

  onUnmounted(() => {
    const element = params.scrollContainerRef.value;
    if (element) {
      element.removeEventListener('scroll', handleScroll);
    }
    domObserver?.disconnect();
    domObserver = null;
  });

  watch(
    () => [params.resetKey.value, params.initialRenderableContentKey.value] as const,
    ([nextResetKey, contentKey], [previousResetKey]) => {
      if (nextResetKey !== previousResetKey) {
        initialEndPending = true;
        scrollIntentRevision += 1;
        pendingScrollToBottomRevision = null;
        mode.value = 'follow-bottom';
        showScrollToBottomBtn.value = false;
      }
      if (contentKey !== null) applyInitialEndIntentIfReady();
    },
    { flush: 'post' },
  );

  return {
    mode: computed(() => mode.value),
    showScrollToBottomBtn,
    /**
     * 用户在当前位置操作内容（点开或收起一轮过程）：之后的行数变化以他正在看的位置为准，
     * 不再跟到底部。一问一答不足一屏时滚动意图还停在“跟随底部”，不改的话点开几百步过程会直接跳到末尾。
     */
    holdReadingPosition: (): void => {
      cancelPendingInitialEnd();
      mode.value = 'anchored';
    },
    /**
     * 内容不足一屏时没有可滚动的距离，也就不会再有滚动事件来更新这里的状态。
     * 收起一轮很长的过程后内容一下子变短，“回到底部”按钮和滚动意图要在这里归位。
     */
    settleContentFitsViewport: (): void => {
      mode.value = 'follow-bottom';
      showScrollToBottomBtn.value = false;
    },
    scrollToBottomManual: scrollToBottom,
    navigateToBottom: async (signal: AbortSignal): Promise<boolean> => {
      cancelPendingInitialEnd();
      mode.value = 'follow-bottom';
      await nextTick();
      if (signal.aborted) return false;
      return params.virtualizer.scrollToEndAndWait(signal);
    },
    scrollToVisualTurn,
    scrollToDecisionCard,
    /** 用户正在滚动（滚轮、触摸、按键、拖动滚动条）；供视觉缓动在手势期间让位。 */
    isUserScrollGestureActive,
  };
}

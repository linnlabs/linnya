import { nextTick, watch } from 'vue';
import type { ConversationContentPhase } from '../../../functions/conversationContentPhase';
import type {
  DecisionCardJumpRequest,
  DecisionCardLocateResult,
} from '../definitions/decisionCardNavigation';
import { shouldMoveFocusToDecisionCard } from '../functions/decisionCardJump';
import { useDecisionCardStore } from '../store/decisionCardStore';
import { findDecisionCardFocusTarget, isTextEntryElement } from './decisionCardElement';
import {
  consumeDecisionCardJump,
  readDecisionCardJumpFocusSnapshot,
} from './requestDecisionCardJump';

function isAbortError(value: unknown): boolean {
  return value instanceof Error && value.name === 'AbortError';
}

function applyDecisionCardFocus(requestId: number, cardElement: HTMLElement | null): void {
  if (!cardElement || typeof document === 'undefined') return;
  const activeElement = document.activeElement;
  const snapshot = readDecisionCardJumpFocusSnapshot(requestId);
  const shouldMove = shouldMoveFocusToDecisionCard({
    activeElementIsTextEntry: isTextEntryElement(activeElement),
    activeElementInsideTargetCard: activeElement !== null && cardElement.contains(activeElement),
    activeElementChangedSinceRequest: snapshot ? activeElement !== snapshot.initialActiveElement : true,
    userTypedSinceRequest: snapshot?.userTypedSinceRequest ?? false,
  });
  if (!shouldMove) return;
  findDecisionCardFocusTarget(cardElement).focus({ preventScroll: true });
}

export interface UseDecisionCardJumpParams {
  readonly isActive: () => boolean;
  readonly conversationId: () => string | null;
  readonly contentPhase: () => ConversationContentPhase;
  readonly isViewLoadFailed: () => boolean;
  readonly hasSubrunDetail: () => boolean;
  readonly closeSubrunDetail: () => void;
  readonly canLocate: () => boolean;
  readonly runNavigation: (navigate: (signal: AbortSignal) => Promise<void>) => Promise<void>;
  readonly locateCard: (decisionCardId: string, signal: AbortSignal) => Promise<DecisionCardLocateResult>;
  readonly readCardElement: (decisionCardId: string) => HTMLElement | null;
}

/**
 * 对话宿主消费一次性决策卡定位请求：
 * 等对话内容就绪、若正停在子运行详情则先退出，再通过主时间线的虚拟滚动和导航锁完成定位与聚焦。
 */
export function useDecisionCardJump(params: UseDecisionCardJumpParams): void {
  const store = useDecisionCardStore();
  let inFlightRequestId: number | null = null;

  async function executeJump(request: DecisionCardJumpRequest): Promise<void> {
    try {
      await params.runNavigation(async (signal) => {
        const outcome = await params.locateCard(request.decisionCardId, signal);
        if (signal.aborted) return;
        if (outcome !== 'scrolled' && outcome !== 'already-visible') return;
        await nextTick();
        if (signal.aborted) return;
        applyDecisionCardFocus(request.requestId, params.readCardElement(request.decisionCardId));
      });
    } catch (caught: unknown) {
      if (!isAbortError(caught)) {
        console.warn('[DecisionCards] 定位到决策卡失败', {
          conversationId: request.conversationId,
          decisionCardId: request.decisionCardId,
          error: caught,
        });
      }
    } finally {
      if (inFlightRequestId === request.requestId) {
        inFlightRequestId = null;
      }
      consumeDecisionCardJump(request.requestId);
    }
  }

  watch(
    () => [
      store.pendingJump,
      params.isActive(),
      params.conversationId(),
      params.contentPhase(),
      params.isViewLoadFailed(),
      params.hasSubrunDetail(),
      params.canLocate(),
    ] as const,
    ([request, isActive, conversationId, contentPhase, isViewLoadFailed, hasSubrunDetail, canLocate]) => {
      if (!request || !isActive || conversationId !== request.conversationId) return;
      if (isViewLoadFailed) {
        consumeDecisionCardJump(request.requestId);
        return;
      }
      if (contentPhase === 'history-loading') return;
      if (contentPhase !== 'ready') {
        consumeDecisionCardJump(request.requestId);
        return;
      }
      if (hasSubrunDetail) {
        params.closeSubrunDetail();
        return;
      }
      if (!canLocate || inFlightRequestId === request.requestId) return;

      inFlightRequestId = request.requestId;
      void executeJump(request);
    },
    { immediate: true, flush: 'post' },
  );
}

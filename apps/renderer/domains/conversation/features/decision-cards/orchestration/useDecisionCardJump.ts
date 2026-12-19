import { nextTick, watch } from 'vue';
import type { ConversationContentPhase } from '../../../functions/conversationContentPhase';
import { useDecisionCardStore, type DecisionCardJumpRequest } from '../store/decisionCardStore';
import { findDecisionCardElement, isTextEntryElement } from './decisionCardElement';

/** 发起一次定位到决策卡的请求；由导航层在打开对话提交后调用，由对话宿主一次性消费。 */
export function requestDecisionCardJump(conversationId: string, decisionCardId: string): void {
  useDecisionCardStore().requestJump(conversationId, decisionCardId, document.activeElement);
}

export function clearDecisionCardJump(): void {
  useDecisionCardStore().clearJump();
}

/** 定位完成时，焦点已在目标卡内或用户后来点进了另一个文字输入框就不移焦点，其余都移到卡片标题。 */
function focusDecisionCard(request: DecisionCardJumpRequest, cardElement: HTMLElement | null): void {
  if (!cardElement) return;
  const active = document.activeElement;
  if (active && cardElement.contains(active)) return;
  if (active !== request.initialActiveElement && isTextEntryElement(active)) return;
  (cardElement.querySelector<HTMLElement>('.decision-card__title[tabindex="-1"]') ?? cardElement)
    .focus({ preventScroll: true });
}

/** 对话宿主消费一次性决策卡定位请求：就绪后退出子运行详情，通过主时间线导航锁定位并移焦。 */
export function useDecisionCardJump(params: {
  readonly isActive: () => boolean;
  readonly conversationId: () => string | null;
  readonly contentPhase: () => ConversationContentPhase;
  readonly hasSubrunDetail: () => boolean;
  readonly closeSubrunDetail: () => void;
  readonly getLocator: () => ((decisionCardId: string, signal: AbortSignal) => Promise<boolean>) | null;
  readonly runNavigation: (navigate: (signal: AbortSignal) => Promise<void>) => Promise<void>;
  readonly cancelNavigation: (signal: AbortSignal) => void;
  readonly containerElement: () => ParentNode | null;
}): void {
  const store = useDecisionCardStore();
  let inFlightRequestId: number | null = null;
  let ownedNavigation: { readonly requestId: number; readonly signal: AbortSignal } | null = null;

  async function executeJump(
    request: DecisionCardJumpRequest,
    locate: (decisionCardId: string, signal: AbortSignal) => Promise<boolean>,
  ): Promise<void> {
    try {
      await params.runNavigation(async (signal) => {
        ownedNavigation = { requestId: request.requestId, signal };
        const located = await locate(request.decisionCardId, signal);
        if (signal.aborted || !located) return;
        await nextTick();
        const container = params.containerElement();
        if (!signal.aborted && container) {
          focusDecisionCard(request, findDecisionCardElement(container, request.decisionCardId));
        }
      });
    } catch (error: unknown) {
      if (!(error instanceof Error && error.name === 'AbortError')) {
        console.warn('[DecisionCards] 定位到决策卡失败', {
          conversationId: request.conversationId, decisionCardId: request.decisionCardId, error,
        });
      }
    } finally {
      if (ownedNavigation?.requestId === request.requestId) ownedNavigation = null;
      if (inFlightRequestId === request.requestId) inFlightRequestId = null;
      store.consumeJump(request.requestId);
    }
  }

  watch(
    () => store.pendingJump,
    request => {
      // 请求被清空或换成下一个时只取消它自己发起的导航；正常完成会先清掉归属再 consumeJump。
      if (!ownedNavigation || request?.requestId === ownedNavigation.requestId) return;
      const navigation = ownedNavigation;
      ownedNavigation = null;
      if (inFlightRequestId === navigation.requestId) inFlightRequestId = null;
      params.cancelNavigation(navigation.signal);
    },
    { flush: 'sync' },
  );

  watch(
    () => [
      store.pendingJump, params.isActive(), params.conversationId(),
      params.contentPhase(), params.hasSubrunDetail(), params.getLocator(),
    ] as const,
    ([request, isActive, conversationId, contentPhase, hasSubrunDetail, locate]) => {
      if (!request || !isActive || conversationId !== request.conversationId) return;
      if (contentPhase !== 'history-loading' && contentPhase !== 'ready') {
        store.consumeJump(request.requestId);
        return;
      }
      if (contentPhase !== 'ready') return;
      if (hasSubrunDetail) {
        params.closeSubrunDetail();
        return;
      }
      if (!locate || inFlightRequestId === request.requestId) return;
      inFlightRequestId = request.requestId;
      void executeJump(request, locate);
    },
    { immediate: true, flush: 'post' },
  );
}

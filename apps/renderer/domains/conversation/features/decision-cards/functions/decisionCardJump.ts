import { clamp } from '@linnya/foundation';
import type { DecisionCard } from '@app/schemas/conversation-decisions';
import type { ConversationVisualRow } from '../../../ui/messageCanvas';

/** 定位到决策卡时，卡片顶边相对可视区顶部保留的正常间距（对应 --space-4）。 */
export const DECISION_CARD_SCROLL_TOP_OFFSET_PX = 16;
const VISIBILITY_EPSILON_PX = 1;

/** 只有待处理或已作答的卡才需要定位；已撤回或已被替换的卡停留在默认位置。 */
export function isJumpableDecisionCard(card: Pick<DecisionCard, 'status'>): boolean {
  return card.status === 'open' || card.status === 'answered';
}

/**
 * 卡片在这段对话里跟着哪一次运行显示：提出它的对话跟着提出它的运行，转交到的对话跟着转交那一轮。
 * 插入卡片行与定位卡片共用这一条判断。
 */
export function resolveDecisionCardRunId(
  card: Pick<DecisionCard, 'conversation_id' | 'run_id' | 'forward'>,
  conversationId: string,
): string | null {
  const runId = card.conversation_id === conversationId ? card.run_id : card.forward?.run_id;
  return runId ?? null;
}

export function findDecisionCardRowIndex(rows: readonly ConversationVisualRow[], decisionCardId: string): number {
  return rows.findIndex(row => row.kind === 'decision-cards' && row.cards.some(card => card.id === decisionCardId));
}

/** 卡片完整落在可视区（顶边到底部输入区上方）内即视为已可见，不再滚动。 */
export function isDecisionCardVisibleInViewport(geometry: {
  readonly cardTop: number;
  readonly cardBottom: number;
  readonly viewportTop: number;
  readonly viewportBottom: number;
}): boolean {
  return geometry.cardBottom > geometry.cardTop
    && geometry.viewportBottom > geometry.viewportTop
    && geometry.cardTop >= geometry.viewportTop - VISIBILITY_EPSILON_PX
    && geometry.cardBottom <= geometry.viewportBottom + VISIBILITY_EPSILON_PX;
}

/** 计算让卡片顶边落在可视区顶部下方正常间距时的目标 scrollTop。 */
export function resolveDecisionCardTargetScrollOffset(input: {
  readonly scrollTop: number;
  readonly scrollHeight: number;
  readonly clientHeight: number;
  readonly viewportTop: number;
  readonly cardTop: number;
}): number {
  const maxScrollTop = Math.max(0, input.scrollHeight - input.clientHeight);
  const cardOffsetInScroll = input.cardTop - input.viewportTop + input.scrollTop;
  return clamp(Math.round(cardOffsetInScroll - DECISION_CARD_SCROLL_TOP_OFFSET_PX), 0, maxScrollTop);
}

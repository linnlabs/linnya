import { clamp } from '@linnya/foundation';
import type { DecisionCard } from '@app/schemas/conversation-decisions';
import type { ConversationVisualRow } from '../../../ui/messageCanvas';

/** 定位到决策卡时，卡片顶边相对可视区顶部保留的正常呼吸间距（对应 --space-4）。 */
export const DECISION_CARD_SCROLL_TOP_OFFSET_PX = 16;

/** 卡片高度超过可视区时，只要顶边落在可视区上段即视为已在视口内，避免无意义微调。 */
const TALL_CARD_TOP_VISIBLE_RATIO = 0.35;
const TALL_CARD_MAX_TOP_OFFSET_PX = 160;
/** 容忍子像素取整（如 0.5px 边框或缩放带来的误差）。 */
const VISIBILITY_EPSILON_PX = 1;

export interface DecisionCardViewportGeometry {
  readonly cardTop: number;
  readonly cardBottom: number;
  readonly viewportTop: number;
  readonly viewportBottom: number;
}

export interface DecisionCardScrollOffsetInput {
  readonly scrollTop: number;
  readonly scrollHeight: number;
  readonly clientHeight: number;
  readonly viewportTop: number;
  readonly cardTop: number;
  readonly topGapPx?: number;
}

export interface DecisionCardFocusPolicyInput {
  readonly activeElementIsTextEntry: boolean;
  readonly activeElementInsideTargetCard: boolean;
  readonly activeElementChangedSinceRequest: boolean;
  readonly userTypedSinceRequest: boolean;
}

/**
 * 只有待处理或已作答的卡才需要定位；已撤回或已被替换的卡停留在默认位置，不把视口拉过去。
 */
export function isJumpableDecisionCard(card: Pick<DecisionCard, 'status'>): boolean {
  return card.status === 'open' || card.status === 'answered';
}

export function findDecisionCardRowIndex(
  rows: readonly ConversationVisualRow[],
  decisionCardId: string,
): number {
  return rows.findIndex(row => (
    row.kind === 'decision-cards' && row.cards.some(card => card.id === decisionCardId)
  ));
}

/**
 * 判断卡片是否已经完整落在可视区（顶部到底部输入栏上方）内。
 * 卡片比整个可视区还高时，只要顶边完整露出在可视区上段就不再滚动。
 */
export function isDecisionCardVisibleInViewport(geometry: DecisionCardViewportGeometry): boolean {
  const visibleHeight = geometry.viewportBottom - geometry.viewportTop;
  if (visibleHeight <= 0) return false;
  const cardHeight = geometry.cardBottom - geometry.cardTop;
  if (cardHeight <= 0) return false;

  if (geometry.cardTop < geometry.viewportTop - VISIBILITY_EPSILON_PX) {
    return false;
  }

  if (cardHeight <= visibleHeight + VISIBILITY_EPSILON_PX) {
    return geometry.cardBottom <= geometry.viewportBottom + VISIBILITY_EPSILON_PX;
  }

  const maxTop = geometry.viewportTop + Math.min(
    visibleHeight * TALL_CARD_TOP_VISIBLE_RATIO,
    TALL_CARD_MAX_TOP_OFFSET_PX,
  );
  return geometry.cardTop <= maxTop + VISIBILITY_EPSILON_PX;
}

/** 计算让卡片顶边停在可视区上方留出正常间距时的目标 scrollTop（按滚动上限钳制）。 */
export function resolveDecisionCardTargetScrollOffset(
  input: DecisionCardScrollOffsetInput,
): number {
  const topGapPx = input.topGapPx ?? DECISION_CARD_SCROLL_TOP_OFFSET_PX;
  const maxScrollTop = Math.max(0, input.scrollHeight - input.clientHeight);
  const cardOffsetInScroll = input.cardTop - input.viewportTop + input.scrollTop;
  return clamp(Math.round(cardOffsetInScroll - topGapPx), 0, maxScrollTop);
}

/**
 * 定位完成后是否把键盘焦点移到卡片标题：
 * - 用户已在目标卡片内操作或输入时，不打断原焦点；
 * - 发起定位之后用户新聚焦到输入框或继续键入（例如卡片晚到期间在输入框打字），不抢焦点；
 * - 用户原本在输入框打字时主动点击应用内提示或通知（点击后没有继续输入），可以移到卡片。
 */
export function shouldMoveFocusToDecisionCard(input: DecisionCardFocusPolicyInput): boolean {
  if (input.activeElementInsideTargetCard) return false;
  if (!input.activeElementIsTextEntry) return true;
  return !input.activeElementChangedSinceRequest && !input.userTypedSinceRequest;
}

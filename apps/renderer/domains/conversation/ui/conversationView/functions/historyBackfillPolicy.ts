import type { MessageWindowLoadMode, MessageWindowStatus } from '../../../message-window';
import type { ConversationScrollMode } from './scrollPositionController';

export interface HistoryBackfillTriggerInput {
  readonly scrollTop: number;
  readonly viewportHeight: number;
  readonly scrollHeight: number;
  readonly scrollMode: ConversationScrollMode;
  readonly hasMoreBefore: boolean;
  readonly windowStatus: MessageWindowStatus;
  readonly loadingMode: MessageWindowLoadMode | null;
  readonly isNavigating: boolean;
}

export interface HistoryForwardFillTriggerInput {
  readonly scrollTop: number;
  readonly viewportHeight: number;
  readonly scrollHeight: number;
  readonly scrollMode: ConversationScrollMode;
  readonly hasMoreAfter: boolean;
  readonly windowStatus: MessageWindowStatus;
  readonly loadingMode: MessageWindowLoadMode | null;
  readonly isNavigating: boolean;
}

function calculateHistoryWindowTriggerThreshold(
  viewportHeight: number,
  scrollHeight: number,
): number {
  return Math.max(viewportHeight * 2, scrollHeight / 4);
}

function canLoadWindowPage(input: {
  readonly windowStatus: MessageWindowStatus;
  readonly loadingMode: MessageWindowLoadMode | null;
  readonly isNavigating: boolean;
}): boolean {
  return input.windowStatus === 'ready'
    && input.loadingMode === null
    && !input.isNavigating;
}

export function shouldTriggerLoadBefore(input: HistoryBackfillTriggerInput): boolean {
  return input.scrollTop < calculateHistoryWindowTriggerThreshold(input.viewportHeight, input.scrollHeight)
    && input.hasMoreBefore
    && input.scrollMode !== 'follow-bottom'
    && canLoadWindowPage(input);
}

export interface LoadBeforeRequestInput extends HistoryBackfillTriggerInput {
  /** 窗口开头是一轮收起的过程（它的用户消息还在窗口之前）。 */
  readonly leadingRowsCollapsed: boolean;
}

/** keepTail：这次往前补页不能为了腾位置把窗口尾部裁掉。 */
export interface LoadBeforeRequest {
  readonly keepTail: boolean;
}

/**
 * 什么时候往前加载更早的消息，以及这次加载能不能裁掉窗口尾部。
 *
 * 平常只有用户往上滚到接近顶部才加载，窗口满了就从尾部裁，尾部离用户正在看的位置很远。
 * 过程收起之后有两种情况不一样：
 * - 内容不足一屏，用户没法滚动，只能由界面自己往前补，否则开启这一轮的用户消息和更早的轮次永远看不到；
 * - 窗口开头是收起的过程，新补进来的行也都收在里面，最终回答就贴在顶部下面。
 * 这两种情况下尾部正是用户在看的内容，窗口装满就停，不裁尾部。
 */
export function resolveLoadBeforeRequest(input: LoadBeforeRequestInput): LoadBeforeRequest | null {
  if (!input.hasMoreBefore || !canLoadWindowPage(input)) return null;
  const underfilled = input.scrollHeight <= input.viewportHeight;
  if (!underfilled && !shouldTriggerLoadBefore(input)) return null;
  return { keepTail: underfilled || input.leadingRowsCollapsed };
}

export function shouldTriggerLoadAfter(input: HistoryForwardFillTriggerInput): boolean {
  const distanceFromBottom = Math.max(input.scrollHeight - input.scrollTop - input.viewportHeight, 0);
  return distanceFromBottom < calculateHistoryWindowTriggerThreshold(input.viewportHeight, input.scrollHeight)
    && input.hasMoreAfter
    && canLoadWindowPage(input);
}

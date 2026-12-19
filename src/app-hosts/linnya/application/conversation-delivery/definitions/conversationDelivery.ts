import type { HostNotificationSummary } from '@app/schemas';
import type { PermissionCeiling } from './flowDeliveryStart';

/**
 * 由 Host 负责送进一段对话的消息：决策答复、主控续派的话、被派对话的结果。
 *
 * 普通插话只在内存里，运行暂停、失败或切走窗口后会退回草稿，没有窗口打开时也没人补发；
 * 这几类消息丢了，用户做过的决定或交回的结果就没有下文，所以先落库，再由 Host 送到为止。
 */
export type ConversationDeliverySource = 'decision_answer' | 'delegation_message' | 'delegation_result';

/**
 * next_step：对话在跑就在一批工具结算后送达，空闲就起一轮。
 * when_idle：等对话空闲再起一轮；同一对话积下的几条合并成一轮，不打断正在进行的回复。
 * with_next_round：不值得单独花一轮，随这段对话因别的事起的下一轮一起送达。
 */
export type ConversationDeliveryTiming = 'next_step' | 'when_idle' | 'with_next_round';

export interface ConversationDeliveryInput {
  /** 请求编号。同号同内容重复提交只有一条；同号不同内容是调用方的错误。 */
  readonly id: string;
  readonly conversationId: string;
  readonly source: ConversationDeliverySource;
  readonly timing: ConversationDeliveryTiming;
  /** 给模型看的正文，要写清是谁说的。 */
  readonly content: string;
  /** 给人看的一行，按界面语言解析；正文不显示在时间线里。 */
  readonly summary: HostNotificationSummary;
  /** 说话的是另一个 Agent 时，收件对话不能因这条消息得到比它更大的权限。用户本人的消息不带。 */
  readonly ceiling?: PermissionCeiling;
}

export type ConversationDeliveryState =
  | { readonly state: 'pending' }
  /** 已随某次运行写进对话。排进内存队列不算送达。 */
  | { readonly state: 'delivered'; readonly runId: string }
  /** 起不来这一轮，例如没有可用模型。原因给人看，条件恢复后可重试。 */
  | { readonly state: 'failed'; readonly reason: string }
  | { readonly state: 'cancelled' };

export interface ConversationDeliveryPort {
  /** 在调用方已打开的写事务里登记，使“答复已选定”和“等待送达”同时成立。 */
  enqueueInTransaction(input: ConversationDeliveryInput): void;
  /** 事务提交后调用：能送就送。重复调用无副作用。 */
  poke(conversationId: string): void;
  read(ids: readonly string[]): ReadonlyMap<string, ConversationDeliveryState>;
  /** 只取消还没送达的。 */
  cancelInTransaction(ids: readonly string[]): void;
}

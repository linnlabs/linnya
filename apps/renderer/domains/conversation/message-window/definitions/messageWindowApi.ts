import type { ConversationUiWindowRefreshRange } from '@app/schemas';
import type { UiMessagesWindowDto, UiMessagesRefreshDto } from './uiMessagesDto';

export type MessageWindowRequestStage = 'request' | 'http' | 'response-json' | 'response-contract';

/** 技术阶段与 HTTP 状态保留到加载边界，不能压成没有上下文的 unknown。 */
export class MessageWindowRequestError extends Error {
  constructor(
    readonly stage: MessageWindowRequestStage,
    readonly httpStatus?: number,
    readonly cause?: unknown,
  ) {
    super(`Conversation window ${stage} failed${httpStatus === undefined ? '' : ` (HTTP ${httpStatus})`}`);
    this.name = 'MessageWindowRequestError';
  }
}

/** around 的锚点：消息 ID，或按运行定位到该运行在对话中的最后一条可见消息。 */
export type MessageWindowAroundAnchor = string | { readonly runId: string };

export interface MessageWindowApiPort {
  readRefresh(conversationId: string, query: ConversationUiWindowRefreshRange): Promise<UiMessagesRefreshDto>;
  readTail(conversationId: string, limit: number): Promise<UiMessagesWindowDto>;
  readBefore(conversationId: string, cursor: number, limit: number): Promise<UiMessagesWindowDto>;
  readAfter(conversationId: string, cursor: number, limit: number): Promise<UiMessagesWindowDto>;
  readAround(conversationId: string, anchor: MessageWindowAroundAnchor, limit: number): Promise<UiMessagesWindowDto>;
}

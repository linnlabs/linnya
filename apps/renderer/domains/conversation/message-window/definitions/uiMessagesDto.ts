import type { RuntimeEvent } from '@linnlabs/linnkit/contracts';
import type {
  ConversationCitationDependencySnapshot,
  ConversationUiMessage,
  ConversationUiWindowUnchanged,
  ConversationUiWindowLeadingTurn,
  ConversationUiWindowTurnAgents,
} from '@app/schemas';

export type UiMessageDto = ConversationUiMessage;

export interface UiMessagesWindowReadyDto {
  readonly success: true;
  readonly conversation_id: string;
  readonly messages: readonly UiMessageDto[];
  readonly leading_turn: ConversationUiWindowLeadingTurn | null;
  /** 按收起读取时，窗口里符合收起条件的轮次（开启它的用户消息 ID）；没声明完整读取的，过程行不随窗口返回。 */
  readonly foldable_turn_ids: readonly string[];
  /** 被收起轮次里真正派出去帮忙的用户 Agent；没有时不带这个字段。 */
  readonly turn_agents?: readonly ConversationUiWindowTurnAgents[];
  readonly citation_dependencies: Readonly<Record<string, ConversationCitationDependencySnapshot>>;
  readonly has_more_before: boolean;
  readonly has_more_after: boolean;
  readonly prev_cursor?: number;
  readonly next_cursor?: number;
  readonly revision: number;
}

export interface UiMessagesPreparingDto {
  readonly success: false;
  readonly status: 'preparing';
  readonly conversation_id: string;
}

/** 启动维护没能重建这段对话的历史；本次运行不会变成 ready，界面不再等待。 */
export interface UiMessagesUnavailableDto {
  readonly success: false;
  readonly status: 'unavailable';
  readonly conversation_id: string;
}

export interface UiMessagesAnchorNotFoundDto {
  readonly success: false;
  readonly error: string;
  readonly conversation_id: string;
  readonly anchor_message_id?: string;
  readonly run_id?: string;
}

export type UiMessagesWindowDto =
  | UiMessagesWindowReadyDto
  | UiMessagesPreparingDto
  | UiMessagesUnavailableDto
  | UiMessagesAnchorNotFoundDto;

export type UiMessagesRefreshDto = UiMessagesWindowDto | ConversationUiWindowUnchanged;

export interface ConversationSubrunTraceReadyDto {
  readonly success: true;
  readonly conversation_id: string;
  readonly parent_tool_call_id: string;
  readonly events: readonly RuntimeEvent[];
  readonly next_cursor: number | null;
  readonly revision: number;
}

import {
  CONVERSATION_UI_WINDOW_MAX_ROWS,
  type ConversationAnswerCompletionReason,
  type ConversationUiWindowLeadingTurn,
  type ConversationUiWindowTurnAgents,
} from '@app/schemas';
import type { AnswerMessage, BaseMessage } from '../../types';
import type { UiMessageDto } from './uiMessagesDto';
import type { Raw } from 'vue';

export const WINDOW_MAX_ROWS = CONVERSATION_UI_WINDOW_MAX_ROWS;

/** scope 重读折叠范围，reconcile 核对已显示的尾页，两者都保留当前画布。 */
export type MessageWindowLoadMode = 'tail' | 'before' | 'after' | 'around' | 'scope' | 'reconcile';

/** 只描述当前读取失败；成功接纳或开始新请求时清除，不进入对话历史。 */
export interface MessageWindowFailure {
  readonly error_kind: 'connection' | 'http' | 'projection' | 'unknown';
  readonly http_status?: number;
}

/**
 * preparing：后端还在重建这段对话的历史，重建完再读即可。
 * unavailable：启动维护重建失败，本次运行读不到，等下次启动重试；不是加载中，也不是读取出错。
 */
export type MessageWindowStatus =
  | 'idle'
  | 'loading'
  | 'ready'
  | 'preparing'
  | 'unavailable'
  | 'error';

export interface WindowMessageRow {
  readonly conversationId: string;
  readonly messageId: string;
  readonly sortSeq: number;
  readonly revision: number;
  readonly dto: UiMessageDto;
  readonly message: BaseMessage;
}

/**
 * Window 行是加载完成后不可变的历史快照，只允许 store 通过替换行或数组更新。
 * 标记 Raw 可阻止 Vue 深代理大段历史 payload；外层 rows 数组仍保持响应式。
 */
export type StoredWindowMessageRow = Raw<WindowMessageRow>;

export interface MessageWindowSnapshot {
  readonly conversationId: string;
  readonly rows: readonly WindowMessageRow[];
  /** 第一行之前最近的一轮；窗口从一轮中段开始时，开头那些行属于它。 */
  readonly leadingTurn: ConversationUiWindowLeadingTurn | null;
  /** 后端判定可收起的轮次；没点开的那些，过程行不在窗口里。 */
  readonly foldableTurnIds: readonly string[];
  /** 被收起轮次里真正派出去帮忙的用户 Agent；旧快照可以没有。 */
  readonly turnAgents?: readonly ConversationUiWindowTurnAgents[];
  readonly hasMoreBefore: boolean;
  readonly hasMoreAfter: boolean;
  readonly prevCursor?: number;
  readonly nextCursor?: number;
  readonly revision: number;
}

export interface MessageWindowStateSnapshot {
  readonly conversationId: string | null;
  readonly status: MessageWindowStatus;
  readonly rows: readonly WindowMessageRow[];
  /** 第一行之前最近的一轮；窗口从一轮中段开始时，开头那些行属于它。 */
  readonly leadingTurn: ConversationUiWindowLeadingTurn | null;
  /** 后端判定可收起的轮次；没点开的那些，过程行不在窗口里。 */
  readonly foldableTurnIds: readonly string[];
  /** 被收起轮次里真正派出去帮忙的用户 Agent。 */
  readonly turnAgents: readonly ConversationUiWindowTurnAgents[];
  readonly hasMoreBefore: boolean;
  readonly hasMoreAfter: boolean;
  readonly prevCursor?: number;
  readonly nextCursor?: number;
  readonly revision: number | null;
  readonly loadingMode: MessageWindowLoadMode | null;
  readonly error: MessageWindowFailure | null;
}

export interface MessageWindowState {
  conversationId: string | null;
  status: MessageWindowStatus;
  rows: StoredWindowMessageRow[];
  leadingTurn: ConversationUiWindowLeadingTurn | null;
  foldableTurnIds: readonly string[];
  turnAgents: readonly ConversationUiWindowTurnAgents[];
  hasMoreBefore: boolean;
  hasMoreAfter: boolean;
  prevCursor?: number;
  nextCursor?: number;
  revision: number | null;
  loadingMode: MessageWindowLoadMode | null;
  /** 仅成功 detached refresh 接纳时记录，用于同代次的工具读模型交接。 */
  detachedRefreshGeneration: number | null;
  error: MessageWindowFailure | null;
}

export interface MergeWindowAndLiveResult {
  readonly messages: readonly BaseMessage[];
  readonly rows: readonly WindowMessageRow[];
  /**
   * 仅用于诊断绕过 admission 后形成的非法状态。
   * 生产写入必须在 window/live 各自入口拒绝冲突，selector 不负责吞错或修复身份。
   */
  readonly conflicts: readonly WindowLiveMessageConflict[];
}

export type WindowLiveMessageConflict =
  | {
      readonly kind: 'message_type';
      readonly messageId: string;
      readonly windowType: BaseMessage['type'];
      readonly liveType: BaseMessage['type'];
    }
  | {
      readonly kind: 'answer_seal';
      readonly messageId: string;
      readonly windowType: AnswerMessage['type'];
      readonly liveType: AnswerMessage['type'];
      readonly windowCompletionReason: ConversationAnswerCompletionReason;
      readonly liveCompletionReason: ConversationAnswerCompletionReason;
      readonly contentMismatch: boolean;
    };

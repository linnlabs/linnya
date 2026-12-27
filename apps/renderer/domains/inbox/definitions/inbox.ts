import type { InboxItem, InboxPage } from '@app/schemas/inbox';

/** 项目收件箱的列表筛选状态。 */
export type InboxStatusFilter = 'pending' | 'handled' | 'all';

/** 项目收件箱配置，直接沿用后端分页合同中的 settings 形状。 */
export type InboxSettings = InboxPage['settings'];

/** 收件箱列表查询请求。传入 `item_id` 时用于按单条精确查询，`status` 默认由后端按 `all` 处理。 */
export interface InboxListRequest {
  readonly project_id: string;
  readonly status?: InboxStatusFilter;
  readonly cursor?: string;
  readonly limit?: number;
  readonly item_id?: string;
}

/** 收件箱单条来件的操作类型。 */
export type InboxUpdateAction = 'read' | 'handle' | 'reopen' | 'deliver';

/** 收件箱单条来件更新请求。`action === 'deliver'` 时传入当前项目内已有对话的 `conversation_id`。 */
export interface InboxUpdateRequest {
  readonly project_id: string;
  readonly item_id: string;
  readonly action: InboxUpdateAction;
  readonly conversation_id?: string;
}

/** 项目收件箱配置请求。`conversation_id: null` 表示清除默认送达目标。 */
export interface InboxConfigureRequest {
  readonly project_id: string;
  readonly muted?: boolean;
  readonly conversation_id?: string | null;
}

/** 由 app 层注入的项目内已有对话选项，避免收件箱域反向依赖对话域内部实现。 */
export interface InboxConversationOption {
  readonly id: string;
  readonly title: string;
}

/** 单个项目的收件箱计数快照。 */
export interface InboxProjectCounts {
  readonly pendingCount: number;
  readonly unreadCount: number;
}

/** 默认每页加载条数。 */
export const INBOX_DEFAULT_PAGE_LIMIT = 30;

/** 交给 Agent / 默认送达等界面投影复用的窄状态色调。 */
export type InboxTone = 'neutral' | 'accent' | 'success' | 'warning' | 'error' | 'muted';

export type InboxItemDelivery = InboxItem['delivery'];
export type InboxItemDirection = InboxItem['direction'];

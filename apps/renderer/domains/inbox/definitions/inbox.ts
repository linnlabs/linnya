import type { InboxItem, InboxListRequest, InboxUpdateRequest } from '@app/schemas/inbox';
export type { InboxConfigureRequest, InboxListRequest, InboxSettings, InboxUpdateRequest } from '@app/schemas/inbox';

export type InboxStatusFilter = NonNullable<InboxListRequest['status']>;
export type InboxUpdateAction = InboxUpdateRequest['action'];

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

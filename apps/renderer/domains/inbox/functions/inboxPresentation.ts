import type { InboxItem, InboxNotice } from '@app/schemas/inbox';
import type { CustomSelectOption } from '@linnya/renderer-ui';
import type {
  InboxConversationOption,
  InboxItemDelivery,
  InboxItemDirection,
  InboxProjectCounts,
  InboxStatusFilter,
  InboxTone,
} from '../definitions/inbox';
import type { InboxMessageResolver } from '../definitions/inboxMessages';

export interface InboxBadgePresentation {
  readonly text: string;
  readonly tone: InboxTone;
}

/** 未设置默认送达目标时在选择器中使用的哨兵值，提交配置时映射回 `null`。 */
export const INBOX_CLEAR_CONVERSATION_VALUE = '__inbox_clear_conversation__';

/** 格式化收件箱前台提示文案。合同约定通知不含来件正文，只呈现项目与数量。 */
export function formatInboxNotice(
  notice: Pick<InboxNotice, 'count'>,
  projectName: string | null,
  message: InboxMessageResolver,
): string {
  const safeCount = Math.max(1, Math.floor(notice.count));
  const trimmedProject = projectName?.trim() ?? '';
  if (trimmedProject.length > 0) {
    return safeCount === 1
      ? message('inbox.notify.singleWithProject', { project: trimmedProject })
      : message('inbox.notify.multipleWithProject', { project: trimmedProject, count: safeCount });
  }
  return safeCount === 1
    ? message('inbox.notify.single')
    : message('inbox.notify.multiple', { count: safeCount });
}

export function presentInboxDirection(
  direction: InboxItemDirection,
  message: InboxMessageResolver,
): InboxBadgePresentation {
  return direction === 'outgoing'
    ? { text: message('inbox.direction.outgoing'), tone: 'muted' }
    : { text: message('inbox.direction.incoming'), tone: 'neutral' };
}

export function presentInboxHandledState(
  handledAt: number | null,
  message: InboxMessageResolver,
): InboxBadgePresentation {
  return handledAt === null
    ? { text: message('inbox.status.pending'), tone: 'accent' }
    : { text: message('inbox.status.handled'), tone: 'muted' };
}

export function presentInboxDelivery(
  delivery: InboxItemDelivery,
  message: InboxMessageResolver,
): InboxBadgePresentation {
  switch (delivery) {
    case 'pending':
      return { text: message('inbox.delivery.pending'), tone: 'warning' };
    case 'delivered':
      return { text: message('inbox.delivery.delivered'), tone: 'success' };
    default:
      return { text: message('inbox.delivery.none'), tone: 'muted' };
  }
}

/** 追加分页结果并按 id 去重，后续页出现已存在条目时用较新数据原地替换。 */
export function mergeInboxPageItems(
  existing: readonly InboxItem[],
  incoming: readonly InboxItem[],
): readonly InboxItem[] {
  if (incoming.length === 0) return existing;
  const indexById = new Map<string, number>();
  const result = [...existing];
  for (let i = 0; i < result.length; i += 1) {
    indexById.set(result[i].id, i);
  }
  for (const item of incoming) {
    const existingIndex = indexById.get(item.id);
    if (existingIndex === undefined) {
      indexById.set(item.id, result.length);
      result.push(item);
    } else {
      result[existingIndex] = item;
    }
  }
  return result;
}

/** 判断条目是否满足当前列表筛选条件。 */
export function matchesInboxStatusFilter(
  item: Pick<InboxItem, 'handled_at'>,
  filter: InboxStatusFilter,
): boolean {
  if (filter === 'all') return true;
  return filter === 'pending' ? item.handled_at === null : item.handled_at !== null;
}

/**
 * 将单条更新写回当前列表：仍符合筛选条件时原地更新，否则移出当前列表。
 * 例如在「待处理」列表点击「标为已处理」后立刻移出待处理列表，保持所见即所得。
 */
export function applyUpdatedInboxItem(
  items: readonly InboxItem[],
  updated: InboxItem,
  filter: InboxStatusFilter,
): readonly InboxItem[] {
  const shouldKeep = matchesInboxStatusFilter(updated, filter);
  if (!shouldKeep) {
    return items.filter(item => item.id !== updated.id);
  }
  const index = items.findIndex(item => item.id === updated.id);
  if (index === -1) return items;
  return items.map(item => (item.id === updated.id ? updated : item));
}

/** 根据更新前后的单条变化推导新的待处理数与未读数，并在下限 0 处钳制。 */
export function applyUpdatedInboxCounts(
  counts: InboxProjectCounts,
  previous: Pick<InboxItem, 'handled_at' | 'read_at'> | null,
  updated: Pick<InboxItem, 'handled_at' | 'read_at'>,
): InboxProjectCounts {
  if (!previous) return counts;
  let pendingDelta = 0;
  if (previous.handled_at === null && updated.handled_at !== null) pendingDelta = -1;
  else if (previous.handled_at !== null && updated.handled_at === null) pendingDelta = 1;

  let unreadDelta = 0;
  if (previous.read_at === null && updated.read_at !== null) unreadDelta = -1;
  else if (previous.read_at !== null && updated.read_at === null) unreadDelta = 1;

  return {
    pendingCount: Math.max(0, counts.pendingCount + pendingDelta),
    unreadCount: Math.max(0, counts.unreadCount + unreadDelta),
  };
}

/**
 * 计算列表更新后的选中条目 ID：
 * - 当前选中项仍在列表或固定聚焦项中时保持不变；
 * - 否则回退到固定聚焦项或列表第一项。
 */
export function pickSelectedInboxItemId(
  items: readonly InboxItem[],
  currentSelectedId: string | null,
  pinnedItemId: string | null,
): string | null {
  if (currentSelectedId !== null) {
    if (items.some(item => item.id === currentSelectedId) || currentSelectedId === pinnedItemId) {
      return currentSelectedId;
    }
  }
  if (pinnedItemId !== null) return pinnedItemId;
  return items[0]?.id ?? null;
}

/** 构建项目对话选择器选项，允许清除选项与已删除/不可用当前值的兜底回显。 */
export function buildInboxConversationSelectOptions(params: {
  readonly conversations: readonly InboxConversationOption[];
  readonly selectedConversationId: string | null;
  readonly allowClear: boolean;
  readonly clearLabel: string;
  readonly unavailableLabel: string;
}): readonly CustomSelectOption<string>[] {
  const options: CustomSelectOption<string>[] = [];
  if (params.allowClear) {
    options.push({
      value: INBOX_CLEAR_CONVERSATION_VALUE,
      text: params.clearLabel,
    });
  }
  const hasSelected = params.selectedConversationId !== null
    && params.conversations.some(item => item.id === params.selectedConversationId);
  if (params.selectedConversationId !== null && !hasSelected) {
    options.push({
      value: params.selectedConversationId,
      text: params.unavailableLabel,
      disabled: true,
    });
  }
  for (const conversation of params.conversations) {
    options.push({
      value: conversation.id,
      text: conversation.title,
    });
  }
  return options;
}

/** 解析当前项目对话显示名；在对话列表中找不到时返回 null。 */
export function resolveInboxConversationTitle(
  conversationId: string | null,
  conversations: readonly InboxConversationOption[],
): string | null {
  if (conversationId === null) return null;
  return conversations.find(item => item.id === conversationId)?.title ?? null;
}

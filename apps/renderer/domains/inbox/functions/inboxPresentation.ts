import type { InboxNotice, InboxOverviewItem } from '@app/schemas/inbox';
import type { CustomSelectOption } from '@linnya/renderer-ui';
import type {
  InboxConversationOption,
  InboxItemDelivery,
  InboxItemDirection,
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

/** 发出项明确标为“已发送”，不自动等同于无需处理或对方已回复。 */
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

/**
 * 合并跨项目来件分页结果并按 `(project_id, id)` 去重。
 * 跨项目不依赖单靠 item id 唯一，后续页出现重复条目时用较新数据原地替换，不挪走已有顺序。
 */
export function mergeInboxOverviewItems(
  existing: readonly InboxOverviewItem[],
  incoming: readonly InboxOverviewItem[],
): readonly InboxOverviewItem[] {
  if (incoming.length === 0) return existing;
  const indexByKey = new Map<string, number>();
  const result = [...existing];
  for (let i = 0; i < result.length; i += 1) {
    const item = result[i];
    if (item) indexByKey.set(`${item.project_id}:${item.id}`, i);
  }
  for (const item of incoming) {
    const key = `${item.project_id}:${item.id}`;
    const existingIndex = indexByKey.get(key);
    if (existingIndex === undefined) {
      indexByKey.set(key, result.length);
      result.push(item);
    } else {
      result[existingIndex] = item;
    }
  }
  return result;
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

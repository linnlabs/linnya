import { confirm } from '@shared/composables/confirmDialog';
import { getConversationNeedsPort } from '@/shared/ports/conversationNeedsPort';
import type { ConversationMessageResolver } from '../../definitions/conversationMessages';

interface ConversationDeletionTarget {
  readonly conversationId: string;
  readonly title: string;
}

/**
 * 删除对话前的确认，侧栏单个、批量和项目概览共用。只有一个时写出对话名，右键单项也不说成批量。
 * 提问、审批和决策卡跟着对话一起删，删完无法找回，所以有待办时要先说清件数；没有就不提。
 */
export function confirmConversationDeletion(
  targets: readonly ConversationDeletionTarget[],
  message: ConversationMessageResolver,
): Promise<boolean> {
  const [only] = targets;
  const single = targets.length === 1;
  const needs = getConversationNeedsPort().countNeeds(targets.map(target => target.conversationId));
  return confirm({
    title: message(single ? 'conversation.sidebar.delete.title' : 'conversation.sidebar.batchDelete.title'),
    message: single
      ? message('conversation.sidebar.delete.message', { title: only.title })
      : message('conversation.sidebar.batchDelete.message', { count: targets.length }),
    riskMessage: needs > 0 ? message('conversation.sidebar.delete.needs', { count: needs }) : undefined,
    confirmText: message('conversation.sidebar.delete.confirm'),
    cancelText: message('conversation.sidebar.delete.cancel'),
    isDangerousAction: true,
  });
}

import { confirm } from '@shared/composables/confirmDialog';
import { getConversationNeedsPort } from '@/shared/ports/conversationNeedsPort';
import type { ConversationMessageResolver } from '../../definitions/conversationMessages';

interface ConversationDeletionTarget {
  readonly conversationId: string;
  readonly title: string;
}

/**
 * 删除对话前的确认，侧栏单个、批量和项目概览共用。
 * 提问、审批和决策卡跟着对话一起删，删完无法找回，所以有待办时要先说清件数；没有就不提。
 */
export function confirmConversationDeletion(
  request: ConversationDeletionTarget | { readonly conversationIds: readonly string[] },
  message: ConversationMessageResolver,
): Promise<boolean> {
  const batch = 'conversationIds' in request;
  const needs = getConversationNeedsPort().countNeeds(batch ? request.conversationIds : [request.conversationId]);
  return confirm({
    title: message(batch ? 'conversation.sidebar.batchDelete.title' : 'conversation.sidebar.delete.title'),
    message: batch
      ? message('conversation.sidebar.batchDelete.message', { count: request.conversationIds.length })
      : message('conversation.sidebar.delete.message', { title: request.title }),
    riskMessage: needs > 0 ? message('conversation.sidebar.delete.needs', { count: needs }) : undefined,
    confirmText: message('conversation.sidebar.delete.confirm'),
    cancelText: message('conversation.sidebar.delete.cancel'),
    isDangerousAction: true,
  });
}

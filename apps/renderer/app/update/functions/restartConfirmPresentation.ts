import type { AppUpdateActivity } from '../../../../../src/shared/update/definitions/updateMessage';
import type { UpdateMessageKey } from '../definitions/updateMessages';

/**
 * 按当前阻塞更新的活动种类选择重启确认说明：
 * 只有知识库导入进行中时，不误报“暂停对话/停止命令”。
 */
export function resolveRestartConfirmDescriptionKey(
  activities: readonly AppUpdateActivity[] | null | undefined,
): UpdateMessageKey {
  if (!activities || activities.length === 0) {
    return 'update.restartConfirm.description';
  }
  const hasConversation = activities.some(activity => activity.kind === 'conversation');
  const hasCommands = activities.some(activity => activity.kind === 'commands');
  const hasKnowledge = activities.some(activity => activity.kind === 'knowledge_ingestion');

  if (hasConversation && hasCommands && hasKnowledge) return 'update.restartConfirm.description.all';
  if (hasConversation && hasCommands) return 'update.restartConfirm.description';
  if (hasConversation && hasKnowledge) return 'update.restartConfirm.description.conversationAndKnowledge';
  if (hasConversation) return 'update.restartConfirm.description.conversationOnly';
  if (hasCommands && hasKnowledge) return 'update.restartConfirm.description.commandsAndKnowledge';
  if (hasCommands) return 'update.restartConfirm.description.commandsOnly';
  return 'update.restartConfirm.description.knowledgeOnly';
}

import type Database from 'better-sqlite3';
import { createConversationDeliveryStore } from '../conversation-delivery';

/**
 * 在删除对话事实的同一事务里、派活关系随外键消失之前调用。不说一声，主控会一直等一件已经不存在的事。
 * 提醒只属于主控对话，不引用被派对话。删除是用户自己做的，不为它单独花一轮。
 * 整个项目正在删除时，主控也会一起删掉，不登记。
 */
export function notifyLeadOfDeletedConversation(
  db: Database.Database,
  conversationId: string
): void {
  const link = db
    .prepare<[string], { id: string; title: string; project: string; lead: string }>(
      `SELECT id, title, project_id AS project, lead_conversation_id AS lead FROM conversation_delegations
      WHERE conversation_id=? AND lead_conversation_id IS NOT NULL`
    )
    .get(conversationId);
  if (!link) return;
  const projectDeleting = db
    .prepare('SELECT 1 FROM project_deletion_conversations WHERE project_id=? LIMIT 1')
    .get(link.project);
  if (projectDeleting) return;
  createConversationDeliveryStore(db).enqueueInTransaction({
    id: JSON.stringify(['delegation_deleted', link.id]),
    conversationId: link.lead,
    source: 'delegation_result',
    timing: 'with_next_round',
    content: `System notification. The user deleted the conversation of delegation ${JSON.stringify(link.title)} (${link.id}). Its progress and results are no longer available, and no further report will arrive. Do not start it again unless the user asks.`,
    summary: { key: 'conversation.delegation.deleted', params: { title: link.title } },
  });
}

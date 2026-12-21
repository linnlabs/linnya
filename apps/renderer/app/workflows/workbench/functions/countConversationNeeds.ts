import type { ConversationActivity } from '@app/schemas';
import type { WorkbenchNeed, WorkbenchSummary } from '@app/schemas/workbench';

/** 任务存在多维表格里，删对话带不走，所以没有所属对话。转交过的决策卡仍归提出它的对话。 */
function owningConversation(need: WorkbenchNeed): string | null {
  switch (need.kind) {
    case 'question':
    case 'approval': return need.conversation_id;
    case 'decision': return need.card.conversation_id;
    case 'task': return null;
  }
}

/**
 * 删掉这些对话会一起删掉几件等用户处理的事。
 * 总览只汇总项目里的对话；没有项目的对话改看它自己的运行状态，否则正停着等回答也会说成没有。
 */
export function countConversationNeeds(
  conversationIds: readonly string[],
  summary: WorkbenchSummary | null,
  activityOf: (conversationId: string) => { readonly projectId: string | null; readonly activity: ConversationActivity } | undefined,
): number {
  const targets = new Set(conversationIds);
  const inProjects = (summary?.projects ?? []).flatMap(project => project.needs)
    .filter(need => targets.has(owningConversation(need) ?? '')).length;
  const outside = [...targets].reduce((total, id) => {
    const entry = activityOf(id);
    if (!entry || entry.projectId !== null) return total;
    return total + (entry.activity.state === 'awaiting_answer' ? 1 : 0) + (entry.activity.pending_approval_count ?? 0);
  }, 0);
  return inProjects + outside;
}

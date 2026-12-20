import type { CommandApprovalPendingProjectionV1 } from '@app/schemas/commands';
import type { WorkbenchNeed } from '@app/schemas/workbench';
import type { PendingDecision } from '@app/schemas/conversation-decisions';
import type { ProjectWorkItems } from '@linnya/plugin-host-contract/backend/projectWorkItems';
import { isRecord } from '@linnya/foundation';
import { pendingQuestionnaire, type ConversationControlRunRecord, type readPendingInteraction } from '../../conversation-control';

type PendingInteraction = ReturnType<typeof readPendingInteraction>;

/** 一份问卷算一件事：标题取第一题，另给题数。其他需要确认的工具用它自己的标题。 */
export function questionSummary(interaction: Pick<PendingInteraction, 'toolName' | 'form'>, conversationTitle: string | null) {
  const questionnaire = pendingQuestionnaire(interaction);
  const ownTitle = isRecord(interaction.form) && typeof interaction.form.title === 'string' ? interaction.form.title.trim() : '';
  return {
    questionnaire,
    title: (questionnaire ? questionnaire.questions[0]?.question : ownTitle) || conversationTitle || interaction.toolName,
    question_count: questionnaire?.questions.length ?? null,
  };
}

export function projectQuestionNeed(
  run: ConversationControlRunRecord, interaction: PendingInteraction, conversationTitle: string | null,
): WorkbenchNeed {
  const { title, question_count } = questionSummary(interaction, conversationTitle);
  return {
    kind: 'question',
    id: interaction.interactionId,
    since: run.pausedAt ?? run.updatedAt,
    conversation_id: run.conversationId,
    run_id: run.runId,
    tool_name: interaction.toolName,
    title, question_count,
  };
}

/** `reason` 给审批规则的稳定代码，说法归界面；命令原文不放进来。 */
export function projectApprovalNeed(approval: CommandApprovalPendingProjectionV1): WorkbenchNeed {
  const reason = approval.reasons[0];
  return {
    kind: 'approval',
    id: approval.approval_request_id,
    since: approval.requested_at_ms,
    conversation_id: approval.conversation_id,
    run_id: approval.agent_run_id,
    description: approval.description ?? null,
    reason: reason ? (reason.type === 'fixed_risk_rule' ? reason.category : reason.type) : null,
  };
}

export function projectDecisionNeed(card: PendingDecision): WorkbenchNeed {
  return { kind: 'decision', id: card.id, since: card.forward?.forwarded_at ?? card.created_at, card };
}

export function projectTaskNeeds(items: ProjectWorkItems): WorkbenchNeed[] {
  if (items.state !== 'ready') return [];
  return items.needs.map(need => ({
    kind: 'task',
    id: need.recordId,
    since: need.since,
    title: need.title,
    cause: need.cause,
    note: need.note?.trim() || null,
    document_node_id: need.documentId,
    record_id: need.recordId,
    revision: need.revision,
    deliverables: need.deliverables.map(document => ({
      document_node_id: document.documentId, title: document.title, document_type: document.documentType,
    })),
  }));
}

/** 卡着 Agent 的先处理：提问和审批在前，决策其次，任务最后。 */
const RANK: Readonly<Record<WorkbenchNeed['kind'], number>> = { question: 0, approval: 0, decision: 1, task: 2 };

export function compareNeeds(left: WorkbenchNeed, right: WorkbenchNeed): number {
  return RANK[left.kind] - RANK[right.kind] || left.since - right.since || left.id.localeCompare(right.id);
}

import { QuestionnaireAnswersSchema, type QuestionnaireData } from '@app/schemas';
import type { WorkbenchHandled, WorkbenchHandledPage, WorkbenchSource } from '@app/schemas/workbench';
import type { HandledProjectWorkItem } from '@linnya/plugin-host-contract/backend/projectWorkItems';
import type { InteractionReply, UserDecisionAnswer } from '../definitions/workbenchPorts';
import { questionSummary } from './projectNeeds';

const PAGE_SIZE = 50;
export const HANDLED_READ_LIMIT = PAGE_SIZE + 1;

/** 只展开单题的结构化答案。其他工具的 response 可能是参数或路径，不能当作文字答案。 */
function singleQuestionAnswers(form: QuestionnaireData | null, response: unknown): string[] {
  if (form?.questions.length !== 1) return [];
  const parsed = QuestionnaireAnswersSchema.safeParse(response);
  if (!parsed.success) return [];
  const question = form.questions[0];
  const { answers, multiAnswers, textAnswers, otherAnswers } = parsed.data;
  if (question.type === 'text') {
    const text = textAnswers[question.id]?.trim();
    return text ? [text] : [];
  }
  const ids = question.type === 'multi' ? multiAnswers[question.id] ?? [] : [answers[question.id]];
  return ids.flatMap(id => {
    const label = id === '__other__' ? otherAnswers[question.id]?.trim() : question.options?.find(o => o.id === id)?.label;
    return label ? [label] : [];
  });
}

export function handledQuestion(reply: InteractionReply): WorkbenchHandled {
  const { title, question_count, questionnaire } = questionSummary(reply, reply.conversationTitle);
  const { status, response } = reply.interaction;
  return {
    kind: 'question', id: reply.interactionId, at: reply.at, project_id: reply.projectId,
    conversation_id: reply.conversationId, title, question_count, outcome: status === 'submitted' ? 'answered' : status,
    answers: status === 'submitted' ? singleQuestionAnswers(questionnaire, response) : [],
  };
}

export function handledDecision({ id, projectId, conversationId, proposal, answer }: UserDecisionAnswer): WorkbenchHandled {
  const option = answer.option_id === null ? { label: null } : proposal.options.find(item => item.id === answer.option_id);
  if (!option) throw new Error('决策答复与提案选项不符');
  return {
    kind: 'decision', id, project_id: projectId, conversation_id: conversationId, at: answer.answered_at,
    title: proposal.title, option_label: option.label, note: answer.note,
  };
}

export function handledTask(item: HandledProjectWorkItem): WorkbenchHandled {
  return {
    kind: 'task', id: item.id, project_id: item.projectId, at: item.at,
    document_node_id: item.documentId, record_id: item.recordId, title: item.title, outcome: item.outcome, note: item.note,
  };
}

/** before 不含自身。把第 50 件所在的整批留在本页，批量操作再多也能向前翻。 */
export function handledPage(items: WorkbenchHandled[], unavailable: WorkbenchSource[]): WorkbenchHandledPage {
  items.sort((a, b) => b.at - a.at || a.kind.localeCompare(b.kind) || a.id.localeCompare(b.id));
  if (items.length <= PAGE_SIZE) return { items, next_before: null, unavailable };
  const boundary = items[PAGE_SIZE - 1].at;
  return { items: items.filter(item => item.at >= boundary), next_before: boundary, unavailable };
}

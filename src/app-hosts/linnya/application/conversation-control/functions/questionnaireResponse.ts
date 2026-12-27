import {
  compileAnswersToText, QuestionnaireDataSchema, type ConversationInteractionResponseRequest,
  type QuestionnaireAnswers, type QuestionnaireData,
} from '@app/schemas';
import { ConversationControlError } from '../definitions/conversationControlError';
import type { PendingInteractionControl } from './readPendingInteraction';

/** 待办摘要、展开和提交用同一条识别规则，避免把其他工具的确认表单当作问卷。 */
export function pendingQuestionnaire(interaction: Pick<PendingInteractionControl, 'toolName' | 'form'>): QuestionnaireData | null {
  if (interaction.toolName !== 'ask' && interaction.toolName !== 'ask_questions') return null;
  const parsed = QuestionnaireDataSchema.safeParse(interaction.form);
  return parsed.success ? parsed.data : null;
}

function validAnswers(form: QuestionnaireData, input: QuestionnaireAnswers | null): boolean {
  if (input === null) return form.allowSkip;
  const { answers, multiAnswers, textAnswers, otherAnswers } = input;
  const questions = new Map(form.questions.map(q => [q.id, q]));
  if (Object.keys(answers).some(id => questions.get(id)?.type !== 'single')
    || Object.keys(multiAnswers).some(id => questions.get(id)?.type !== 'multi')
    || Object.keys(textAnswers).some(id => questions.get(id)?.type !== 'text')
    || Object.keys(otherAnswers).some(id => !questions.get(id)?.allowOther)) return false;

  return form.questions.every(q => {
    if (q.type === 'text') return !q.required || !!textAnswers[q.id]?.trim();
    // 对话表单也会交付未作答的可选题，单选用空串，多选用空数组。
    const single = answers[q.id];
    const selected = q.type === 'multi' ? multiAnswers[q.id] ?? [] : single ? [single] : [];
    if (!selected.length) return !q.required;
    if (q.maxSelect !== undefined && selected.length > q.maxSelect) return false;
    if (new Set(selected).size !== selected.length) return false;
    return selected.every(id => id === '__other__'
      ? q.allowOther && !!otherAnswers[q.id]?.trim()
      : q.options?.some(option => option.id === id));
  });
}

export function projectQuestionnaireResponse(
  interaction: PendingInteractionControl, answers: QuestionnaireAnswers | null,
): Pick<ConversationInteractionResponseRequest, 'observation' | 'data' | 'interaction_status' | 'interaction_response'> {
  const form = pendingQuestionnaire(interaction);
  if (!form) throw new ConversationControlError('interaction_mismatch', '当前没有等待回答的问卷。');
  if (!validAnswers(form, answers)) throw new ConversationControlError('invalid_request', '答案与问卷不符。');
  // 工具结果的 data 包一层 answers，终态交互则直接存四组选择，重载对话时才能还原原表单。
  return {
    observation: compileAnswersToText(form, answers),
    data: answers === null ? { skipped: true } : { answers },
    interaction_status: answers === null ? 'skipped' : 'submitted',
    interaction_response: answers ?? { skipped: true },
  };
}

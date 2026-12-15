import type { BaseMessage } from '../../../../../types';
import type { AnswerMarkdownCitationSource } from '../../../../../features/citation-presentation';

/** 复制与另存读同一份回答源：原始 Markdown，加上用来找引用来源的 turnId。 */
export function readAnswerCitationSources(
  answers: readonly BaseMessage[],
): readonly AnswerMarkdownCitationSource[] {
  return answers.map(answer => {
    const rawTurnId = answer.type === 'summarization_progress' ? undefined : answer.metadata?.turn_id;
    const turnId = typeof rawTurnId === 'string' && rawTurnId.trim().length > 0 ? rawTurnId.trim() : undefined;
    return { content: answer.content, turnId };
  });
}

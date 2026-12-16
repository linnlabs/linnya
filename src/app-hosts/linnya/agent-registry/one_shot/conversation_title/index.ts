import { buildPrompt } from '../../prompt.builder';
import type { OneShotDefinition } from '../definitions';
import { dataTag } from '../shared/dataTag';
import { CONVERSATION_TITLE_SINGLE_TURN_PROMPT } from './prompt';
import { stripThinkAndReasoning } from '../shared/stripThinkAndReasoning';

const MAX_TITLE_LENGTH = 40;

function trimTitleLength(title: string): string {
  return Array.from(title).slice(0, MAX_TITLE_LENGTH).join('').trim();
}

export const conversationTitle: OneShotDefinition<'conversation_title'> = {
  systemPrompt() {
    return buildPrompt(CONVERSATION_TITLE_SINGLE_TURN_PROMPT, {});
  },
  userMessage({ userText }) {
    const message = dataTag('user_message', userText.replace(/\s+/g, ' ').trim());
    return dataTag('conversation', message);
  },
  processResponse(rawResponse) {
    const lines = stripThinkAndReasoning(rawResponse)
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line.length > 0);
    const firstLine = lines[0] ?? '';

    const cleaned = firstLine
      .replace(/^title[:：]\s*/i, '')
      .replace(/^标题[:：]\s*/i, '')
      .replace(/^对话标题[:：]\s*/i, '')
      .replace(/^["“”'‘’`]+|["“”'‘’`]+$/g, '')
      .replace(/[。.!！?？；;：:]+$/g, '')
      .trim();

    return trimTitleLength(cleaned);
  },
};

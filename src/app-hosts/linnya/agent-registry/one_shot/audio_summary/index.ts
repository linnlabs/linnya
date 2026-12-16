import { buildPrompt } from '../../prompt.builder';
import type { OneShotDefinition } from '../definitions';
import { dataTag } from '../shared/dataTag';
import { AUDIO_SUMMARY_SINGLE_TURN_PROMPT } from './prompt';
import { stripThinkAndReasoning } from '../shared/stripThinkAndReasoning';

export const audioSummary: OneShotDefinition<'audio_summary'> = {
  systemPrompt() {
    return buildPrompt(AUDIO_SUMMARY_SINGLE_TURN_PROMPT, {});
  },
  userMessage({ transcript, userNotes }) {
    const sections = [dataTag('audio_transcript', transcript)];
    if (userNotes) sections.push(dataTag('user_notes', userNotes));
    return sections.join('\n\n');
  },
  processResponse(rawResponse) {
    return stripThinkAndReasoning(rawResponse)
      .replace(/^Here is the summary[:：]?\s*/gim, '')
      .replace(/^纪要如下[:：]?\s*/gim, '')
      .replace(/^摘要如下[:：]?\s*/gim, '')
      .replace(/^The summary is[:：]?\s*/gim, '')
      .trim();
  },
};

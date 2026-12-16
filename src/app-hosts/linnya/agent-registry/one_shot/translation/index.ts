import { buildPrompt } from '../../prompt.builder';
import type { OneShotDefinition } from '../definitions';
import { dataTag } from '../shared/dataTag';
import { TRANSLATION_SINGLE_TURN_PROMPT } from './prompt';
import { stripThinkAndReasoning } from '../shared/stripThinkAndReasoning';

export const translation: OneShotDefinition<'translation'> = {
  systemPrompt() {
    return buildPrompt(TRANSLATION_SINGLE_TURN_PROMPT, {});
  },
  userMessage({ text, targetLanguage, glossary }) {
    const sections = [dataTag('text_to_translate', text), dataTag('target_language', targetLanguage)];
    const terms = Object.entries(glossary ?? {}).map(([term, translation]) => `${term} → ${translation}`);
    if (terms.length) sections.push(dataTag('glossary', terms.join('\n')));
    return sections.join('\n\n');
  },
  processResponse(rawResponse) {
    return stripThinkAndReasoning(rawResponse)
      .replace(/^\s*translation[:：]\s*/gim, '')
      .replace(/^\s*翻译[:：]\s*/gim, '')
      .replace(/^Here is the translation[:：]?\s*/gim, '')
      .replace(/^翻译如下[:：]?\s*/gim, '')
      .replace(/^The translation is[:：]?\s*/gim, '')
      .trim();
  },
};

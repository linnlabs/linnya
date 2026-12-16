import type { OneShotPurpose } from '@app/schemas';
import type { OneShotData, OneShotDefinition } from './definitions';
import { autocomplete } from './autocomplete';
import { writing } from './writing';
import { translation } from './translation';
import { audioSummary } from './audio_summary';
import { conversationTitle } from './conversation_title';

const definitions: { [P in OneShotPurpose]: OneShotDefinition<P> } = {
  autocomplete,
  writing,
  translation,
  audio_summary: audioSummary,
  conversation_title: conversationTitle,
};

export function prepareOneShot<P extends OneShotPurpose>({ purpose, input }: OneShotData<P>) {
  const definition = definitions[purpose];
  return {
    system: definition.systemPrompt(),
    user: definition.userMessage(input),
    processResponse: definition.processResponse,
  };
}

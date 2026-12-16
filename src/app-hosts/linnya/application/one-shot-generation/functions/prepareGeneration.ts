import type { OneShotGenerationRequest } from '@app/schemas';
import type { TextGenerationRequest } from 'src/domains/model-inference';
import { prepareOneShot } from '../../../agent-registry/one_shot';

export function prepareGeneration(request: OneShotGenerationRequest, signal?: AbortSignal) {
  const { system, user, processResponse } = prepareOneShot(request);
  const generation: TextGenerationRequest = {
    modelId: request.modelId,
    reasoningEffort: request.reasoningEffort === 'off' ? 'none' : request.reasoningEffort,
    messages: [
      { role: 'system', content: system },
      { role: 'user', content: [{ type: 'text', text: user }] },
    ],
    signal,
  };
  return { generation, processResponse };
}

import type { OneShotGenerationRequest } from '@app/schemas';
import { resolveEffectiveEffort, type ModelReasoningConfig } from '@linnlabs/linnkit/contracts';
import type { TextGenerationRequest } from 'src/domains/model-inference';
import { prepareOneShot } from '../../../agent-registry/one_shot';

export function prepareGeneration(
  request: OneShotGenerationRequest,
  reasoning: ModelReasoningConfig | undefined,
  signal?: AbortSignal,
) {
  const { system, user, processResponse } = prepareOneShot(request);
  // 沿用的主模型档位可能超出目标模型能力。一次性调用不经过 LlmNode，在这里复用同一裁剪规则。
  const effort = resolveEffectiveEffort(request.reasoningEffort, reasoning);
  const generation: TextGenerationRequest = {
    purpose: request.purpose,
    modelId: request.modelId,
    ...(effort === null ? {} : { reasoningEffort: effort === 'off' ? 'none' : effort }),
    messages: [
      { role: 'system', content: system },
      { role: 'user', content: [{ type: 'text', text: user }] },
    ],
    signal,
  };
  return { generation, processResponse };
}

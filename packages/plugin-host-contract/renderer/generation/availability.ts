import type { GenerationReadinessFacts } from '@app/schemas';
import type { GenerationAvailability, GenerationReadiness } from '../modelConfiguration.ts';

const messageKeys = {
  credential_missing: 'plugins.generation.credentialMissing',
  capability_missing: 'plugins.generation.capabilityMissing',
  route_missing: 'plugins.generation.routeMissing',
} as const;
function unavailable(kind: 'text' | 'image', fact: Exclude<GenerationReadinessFacts['text'], true>): Extract<GenerationReadiness, { available: false }> {
  if (fact !== false) return { available: false, reason: fact, messageKey: messageKeys[fact] };
  return kind === 'text'
    ? { available: false, reason: 'text_generation.model_not_configured', messageKey: 'plugins.generation.textNotConfigured' }
    : { available: false, reason: 'image_generation.model_not_configured', messageKey: 'plugins.generation.imageNotConfigured' };
}

/** 加载异常可能带有连接信息，只交付已登记的原因和可展示文案键。 */
export function generationAvailability(facts: GenerationReadinessFacts | null): GenerationAvailability {
  if (!facts) {
    const failure = { available: false, reason: 'generation.catalog_unavailable', messageKey: 'plugins.generation.catalogUnavailable' } as const;
    return { text: failure, image: failure };
  }
  return {
    text: facts.text === true ? { available: true } : unavailable('text', facts.text),
    image: typeof facts.image === 'object' ? { available: true, shape: facts.image.shape } : unavailable('image', facts.image),
  };
}

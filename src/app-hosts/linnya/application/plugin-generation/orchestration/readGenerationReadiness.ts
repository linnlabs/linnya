import type { GenerationReadinessFacts } from '@app/schemas';
import type { ModelCatalog } from 'src/domains/model-catalog';
import type { ProviderAccountRegistry } from 'src/domains/provider-account';
import { evaluateModelRuntimeAvailability, type SelectableModelCapability } from '../../model-runtime-availability';

export function createGenerationReadinessReader(
  catalog: Pick<ModelCatalog, 'getModel' | 'getInferenceEndpoints' | 'hasCredential'>,
  accounts: Pick<ProviderAccountRegistry, 'hasCredential'>,
) {
  return (ids: { text?: string; image?: string }): GenerationReadinessFacts => {
    const context = {
      inferenceEndpoints: catalog.getInferenceEndpoints(),
      hasModelCredential: (id: string) => catalog.hasCredential(id),
      hasProviderAccountCredential: (id: string) => accounts.hasCredential(id),
    };
    function check(id: string | undefined, capability: SelectableModelCapability) {
      const model = id && catalog.getModel(id);
      if (!model) return false;
      const result = evaluateModelRuntimeAvailability({ model, capability, context });
      return result.available || result.reason;
    }
    return { text: check(ids.text, 'chat'), image: check(ids.image, 'image_generation') };
  };
}

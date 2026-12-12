import type { GenerationReadinessFacts } from '@app/schemas';
import { readImageGenerationShapeConstraint } from 'src/domains/image-generation';
import type { ModelCatalog, ModelConfig } from 'src/domains/model-catalog';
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
    function check(model: ModelConfig | undefined, capability: SelectableModelCapability) {
      if (!model) return false;
      const result = evaluateModelRuntimeAvailability({ model, capability, context });
      return result.available || result.reason;
    }
    const textModel = ids.text ? catalog.getModel(ids.text) : undefined;
    const imageModel = ids.image ? catalog.getModel(ids.image) : undefined;
    const image = check(imageModel, 'image_generation');
    return {
      text: check(textModel, 'chat'),
      image: image === true ? { shape: readImageGenerationShapeConstraint(imageModel?.image_generation).kind } : image,
    };
  };
}

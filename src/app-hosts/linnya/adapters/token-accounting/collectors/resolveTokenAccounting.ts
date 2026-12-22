import type { TokenPricing } from '@linnlabs/linnkit/contracts';
import { modelCatalog } from 'src/domains/model-catalog';

interface ModelTokenAccountingMetadata {
  pricing?: TokenPricing;
}

export type ModelTokenAccountingResolver = (
  modelId: string
) => ModelTokenAccountingMetadata | undefined;

export function defaultResolveTokenAccounting(modelId: string): ModelTokenAccountingMetadata | undefined {
  const model = modelCatalog.getModel(modelId);
  if (!model) {
    return undefined;
  }

  return {
    ...(model.token_pricing ? { pricing: model.token_pricing } : {}),
  };
}

import type { TokenPricing, TokenRoute } from '@linnlabs/linnkit/contracts';
import { modelCatalog } from 'src/domains/model-catalog';

interface ModelTokenAccountingMetadata {
  pricing?: TokenPricing;
  route?: TokenRoute;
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
    ...(model.token_route ? { route: model.token_route } : {}),
  };
}

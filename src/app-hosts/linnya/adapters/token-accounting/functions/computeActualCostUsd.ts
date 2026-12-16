import type { CanonicalLlmUsage, TokenPricing } from '@linnlabs/linnkit/contracts';
import { tokenAccounting } from '@linnlabs/linnkit/runtime-kernel';

/** 估算量、价格缺失和非美元报价均不能作为美元费用入账。 */
export function computeActualCostUsd(usage?: CanonicalLlmUsage, pricing?: TokenPricing): number | undefined {
  if (usage?.confidence !== 'actual') return undefined;
  const cost = tokenAccounting.computeCost(usage, pricing);
  return cost.status === 'computed' && cost.currency === 'USD' ? cost.totalCost : undefined;
}

import { ProviderOnboardingError } from '../definitions/providerOnboardingError';
import type { ProviderOnboardingCatalogPort } from '../definitions/providerOnboardingPorts';

export function requireProviderConnection(catalog: ProviderOnboardingCatalogPort, id: string) {
  const entry = catalog.getConnection(id);
  if (!entry) {
    throw new ProviderOnboardingError(
      'provider_onboarding.provider_not_found',
      'Provider 不存在',
      404
    );
  }
  return entry;
}

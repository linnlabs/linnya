import type {
  OllamaModelRegistrationCommand,
  OllamaModelRegistrationResponse,
} from '@app/schemas/ollama-onboarding';
import type { RegistrationCatalog, RegistrationConfiguration } from '../../model-onboarding';
import type { ProviderConnectionCatalogEntry } from '@linnya/provider-catalog';

export interface OllamaOnboardingCatalogPort {
  getConnection(providerConnectionDefinitionId: string): ProviderConnectionCatalogEntry | undefined;
}

export type OllamaOnboardingModelCatalogPort = RegistrationCatalog;
export type OllamaOnboardingConfigurationPort = RegistrationConfiguration;

export interface OllamaOnboardingIdFactory {
  create(): string;
}

export interface OllamaOnboardingUseCase {
  registerModel(command: OllamaModelRegistrationCommand): Promise<OllamaModelRegistrationResponse>;
}

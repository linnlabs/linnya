import type {
  InferenceEndpointView,
  ModelCatalog,
  NewInferenceEndpoint,
  UserModelRegistration,
} from 'src/domains/model-catalog';
import type { getLogger } from 'src/shared/logger';
import type {
  BeginProviderModelRegistrationInput,
  ProviderConfigurationRegistry,
} from 'src/domains/provider-configuration';

export type EndpointBinding = Pick<
  NewInferenceEndpoint,
  'route_profile_id' | 'endpoint_id' | 'base_url' | 'auth_profile'
>;

export interface EndpointRegistration {
  readonly binding: EndpointBinding;
  readonly endpointResourceId: string;
  readonly reusableEndpoint?: InferenceEndpointView;
  readonly credentialReference?: NewInferenceEndpoint['credential_reference'];
  readonly credentialSecret?: string;
}

export type RegistrationCatalog = Pick<
  ModelCatalog,
  'getModel' | 'getInferenceEndpoints' | 'registerUserModel'
>;

export type RegistrationConfiguration = Pick<
  ProviderConfigurationRegistry,
  | 'getByProviderConnectionDefinitionId'
  | 'beginModelRegistration'
  | 'completeModelRegistration'
  | 'cancelModelRegistration'
>;

export interface ProviderRegistrationPorts {
  readonly modelCatalog: Pick<RegistrationCatalog, 'registerUserModel'>;
  readonly providerConfigurations: RegistrationConfiguration;
  readonly idFactory: { create(): string };
}

export interface ProviderRegistration {
  readonly identity: Pick<
    BeginProviderModelRegistrationInput,
    'provider_definition_id' | 'provider_connection_definition_id' | 'provider_model_id'
  >;
  readonly configuredProviderId?: string;
  readonly reusableEndpoint?: InferenceEndpointView;
  buildPlan(ids: {
    modelId: string;
    endpointResourceId: string;
    configuredProviderId: string;
  }): UserModelRegistration;
}

export interface RegistrationFailurePolicy {
  readonly logger: Pick<ReturnType<typeof getLogger>, 'warn'>;
  readonly source: 'Provider' | 'Ollama';
  isOnboardingError(error: unknown): boolean;
  registrationFailed(message: string): Error;
}

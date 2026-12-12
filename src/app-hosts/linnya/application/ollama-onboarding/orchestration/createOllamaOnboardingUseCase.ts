import type {
  OllamaModelRegistrationCommand,
  OllamaModelRegistrationResponse,
} from '@app/schemas/ollama-onboarding';
import { findFirstCatalogedProviderMember } from 'src/domains/provider-configuration';
import { getLogger } from 'src/shared/logger';

import { OllamaOnboardingError } from '../definitions/ollamaOnboardingError';
import type {
  OllamaOnboardingCatalogPort,
  OllamaOnboardingConfigurationPort,
  OllamaOnboardingIdFactory,
  OllamaOnboardingModelCatalogPort,
  OllamaOnboardingUseCase,
} from '../definitions/ollamaOnboardingPorts';
import {
  matchesRegistrationEndpoint,
  registerConfiguredProviderModel,
} from '../../model-onboarding';
import {
  buildOllamaModelRegistration,
  ollamaLocalBinding,
} from '../functions/buildOllamaModelRegistration';

const logger = getLogger('OllamaOnboarding');

export interface CreateOllamaOnboardingUseCaseDependencies {
  readonly providerCatalog: OllamaOnboardingCatalogPort;
  readonly modelCatalog: OllamaOnboardingModelCatalogPort;
  readonly providerConfigurations: OllamaOnboardingConfigurationPort;
  readonly idFactory: OllamaOnboardingIdFactory;
}

export function createOllamaOnboardingUseCase(
  dependencies: CreateOllamaOnboardingUseCaseDependencies
): OllamaOnboardingUseCase {
  return Object.freeze({
    async registerModel(
      command: OllamaModelRegistrationCommand
    ): Promise<OllamaModelRegistrationResponse> {
      const catalogEntry = dependencies.providerCatalog.getConnection(
        command.provider_connection_definition_id
      );
      if (!catalogEntry) {
        throw new OllamaOnboardingError(
          'ollama_onboarding.provider_not_found',
          'Ollama Provider 不存在',
          404
        );
      }
      const { provider, connection } = catalogEntry;
      if (connection.kind !== 'local_runtime' || connection.model_discovery !== 'local_runtime') {
        throw new OllamaOnboardingError(
          'ollama_onboarding.provider_not_supported',
          '当前入口只接受本地运行时 Provider',
          400
        );
      }

      const configuredProvider =
        dependencies.providerConfigurations.getByProviderConnectionDefinitionId(connection.id);
      // 复用已有连接时，取第一个仍在运行目录里的成员；停用的成员不代表连接。
      const configuredModel = configuredProvider
        ? findFirstCatalogedProviderMember(configuredProvider, modelConfigId =>
            dependencies.modelCatalog.getModel(modelConfigId)
          )?.model
        : undefined;
      const configuredEndpoint = configuredProvider
        ? dependencies.modelCatalog
            .getInferenceEndpoints()
            .find(endpoint => endpoint.id === configuredModel?.inference_endpoint_id)
        : undefined;
      const binding = ollamaLocalBinding(command);
      const reusableEndpoint =
        configuredEndpoint &&
        matchesRegistrationEndpoint(configuredEndpoint, binding) &&
        configuredEndpoint.credential_status === 'not_required'
          ? configuredEndpoint
          : undefined;
      if (configuredProvider && !reusableEndpoint) {
        throw new OllamaOnboardingError(
          'ollama_onboarding.configuration_mismatch',
          '当前 Ollama Provider 已绑定另一服务地址',
          409
        );
      }

      return registerConfiguredProviderModel(
        dependencies,
        {
          identity: {
            provider_definition_id: provider.id,
            provider_connection_definition_id: connection.id,
            provider_model_id: command.endpoint_model_id,
          },
          configuredProviderId: configuredProvider?.id,
          reusableEndpoint,
          buildPlan: ({ modelId, endpointResourceId }) =>
            buildOllamaModelRegistration({
              modelId,
              endpointResourceId,
              command,
              binding,
              reusableEndpoint,
            }),
        },
        {
          logger,
          source: 'Ollama',
          isOnboardingError: error => error instanceof OllamaOnboardingError,
          registrationFailed: message =>
            new OllamaOnboardingError('ollama_onboarding.registration_failed', message, 500),
        }
      );
    },
  });
}

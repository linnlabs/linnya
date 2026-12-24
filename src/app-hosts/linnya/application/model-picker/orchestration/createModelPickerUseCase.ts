import type { ModelPickerSnapshot } from '@app/schemas/model-picker';

import { ModelPickerError } from '../definitions/modelPickerError';
import type {
  ModelPickerModelCatalogPort,
  ModelPickerPreferencesPort,
  ModelPickerProviderAccountPort,
  ModelPickerProviderModelActivationPort,
  ModelPickerProviderModelRepairPort,
  ModelPickerProviderCatalogPort,
  ModelPickerProviderConfigurationPort,
  ModelPickerUseCase,
} from '../definitions/modelPickerPorts';
import { composeSelectableModelMenu } from '../functions/composeSelectableModelMenu';
import type { ProviderModelDiscoveryReadPort } from '../../provider-model-discovery';
import { canRepairUnadmittedProviderModels } from '../../provider-onboarding';

export interface CreateModelPickerUseCaseDependencies {
  readonly discoveredModels: Pick<ProviderModelDiscoveryReadPort, 'read' | 'readAvailable'>;
  readonly providerModelRefresh: {
    supports(connectionId: string): boolean;
    refresh(connectionId: string): Promise<void>;
  };
  readonly providerCatalog: ModelPickerProviderCatalogPort;
  readonly providerConfigurations: ModelPickerProviderConfigurationPort;
  readonly modelCatalog: ModelPickerModelCatalogPort;
  readonly preferences: ModelPickerPreferencesPort;
  readonly providerAccounts: ModelPickerProviderAccountPort;
  readonly providerModelActivation: ModelPickerProviderModelActivationPort;
  readonly providerModelRepair: ModelPickerProviderModelRepairPort;
}

export function createModelPickerUseCase(
  dependencies: CreateModelPickerUseCaseDependencies
): ModelPickerUseCase {
  function read(): ModelPickerSnapshot {
    return composeSelectableModelMenu({
      discovered_models: dependencies.discoveredModels,
      can_refresh_models: connectionId => dependencies.providerModelRefresh.supports(connectionId),
      provider_definitions: dependencies.providerCatalog.list(),
      configured_providers: dependencies.providerConfigurations.list(),
      models: dependencies.modelCatalog.getModels(),
      unadmitted_models: dependencies.modelCatalog.getUnadmittedUserModels(),
      inference_endpoints: dependencies.modelCatalog.getInferenceEndpoints(),
      custom_api_groups: dependencies.modelCatalog.getCustomApiGroups(),
      provider_accounts: dependencies.providerAccounts.list(),
      preferences: dependencies.preferences.read(),
      has_credential: modelConfigId => dependencies.modelCatalog.hasCredential(modelConfigId),
      has_provider_account_credential: accountId =>
        dependencies.providerAccounts.hasCredential(accountId),
      get_credential_status: modelConfigId =>
        dependencies.modelCatalog.getCredentialStatus(modelConfigId),
      get_provider_account_credential_status: accountId =>
        dependencies.providerAccounts.getCredentialStatus(accountId),
    });
  }

  return Object.freeze({
    read,
    async refreshProviderModels(configuredProviderId: string) {
      const provider = dependencies.providerConfigurations
        .list()
        .find(candidate => candidate.id === configuredProviderId);
      if (!provider) {
        throw new ModelPickerError(
          'model_picker.configured_provider_not_found',
          '已配置 Provider 不存在',
          404
        );
      }
      const connectionId = provider.provider_connection_definition_id;
      if (dependencies.providerModelRefresh.supports(connectionId)) {
        await dependencies.providerModelRefresh.refresh(connectionId);
      }
      // 用户 2026-11-26 定：刷新即按 Provider 最新定义修复停用成员；先刷新，修复用的才是最新定义。
      // 没有在线刷新的 bundled Provider 也走这里，用安装包内的定义修复。
      const connection = dependencies.providerCatalog.getConnection(connectionId)?.connection;
      if (connection && canRepairUnadmittedProviderModels(connection)) {
        await dependencies.providerModelRepair.repairUnadmittedProviderModels(connectionId);
      }
      return read();
    },
    async setProviderVisibility(
      configuredProviderId: string,
      visible: boolean
    ): Promise<ModelPickerSnapshot> {
      if (
        !dependencies.providerConfigurations
          .list()
          .some(provider => provider.id === configuredProviderId)
      ) {
        throw new ModelPickerError(
          'model_picker.configured_provider_not_found',
          '已配置 Provider 不存在',
          404
        );
      }
      await dependencies.preferences.setProviderVisibility(configuredProviderId, visible);
      return read();
    },
    async setModelVisibility(
      modelConfigId: string,
      visible: boolean
    ): Promise<ModelPickerSnapshot> {
      const model = dependencies.modelCatalog.getModel(modelConfigId);
      if (!model) {
        throw new ModelPickerError('model_picker.model_not_found', '模型不存在', 404);
      }
      const isManagedModel =
        model.catalog_source === 'account' ||
        model.catalog_source === 'user';
      if (!isManagedModel) {
        throw new ModelPickerError('model_picker.model_not_managed', '该模型不能在“对话模型”中管理', 400);
      }
      await dependencies.preferences.setModelVisibility(modelConfigId, visible);
      return read();
    },
    async activateProviderModel(
      configuredProviderId: string,
      providerModelId: string
    ): Promise<ModelPickerSnapshot> {
      const configuredProvider = dependencies.providerConfigurations
        .list()
        .find(provider => provider.id === configuredProviderId);
      if (!configuredProvider) {
        throw new ModelPickerError(
          'model_picker.configured_provider_not_found',
          '已配置 Provider 不存在',
          404
        );
      }
      const catalogEntry = dependencies.providerCatalog.getConnection(
        configuredProvider.provider_connection_definition_id
      );
      const availableModels =
        dependencies.discoveredModels.readAvailable(
          configuredProvider.provider_connection_definition_id
        ) ?? catalogEntry?.connection.models;
      const isImageModel =
        catalogEntry?.connection.image_models?.some(model => model.id === providerModelId) ?? false;
      if (!isImageModel && !availableModels?.some(model => model.id === providerModelId)) {
        throw new ModelPickerError(
          'model_picker.provider_model_not_found',
          'Provider 目录模型不存在',
          404
        );
      }
      await dependencies.providerModelActivation.registerDirectProviderModel({
        provider_connection_definition_id: configuredProvider.provider_connection_definition_id,
        provider_model_id: providerModelId,
      });
      return read();
    },
  });
}

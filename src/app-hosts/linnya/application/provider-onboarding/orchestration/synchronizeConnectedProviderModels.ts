import type { DirectProviderModelRegistrationCommand, DirectProviderModelRegistrationResponse } from '@app/schemas/provider-onboarding';
import type { ProviderConnectionDefinition, ProviderModelDefinition } from '@linnya/provider-catalog';
import type { ModelConfig } from 'src/domains/model-catalog';
import { getLogger } from 'src/shared/logger';
import { ProviderOnboardingError } from '../definitions/providerOnboardingError';
import type {
  ProviderOnboardingAccountModelDiscoveryPort,
  ProviderOnboardingAccountPort,
  ProviderOnboardingCatalogPort,
  ProviderOnboardingConfigurationPort,
  ProviderOnboardingModelCatalogPort,
  ProviderOnboardingModelRemovalPort,
} from '../definitions/providerOnboardingPorts';
import { findStaleConfiguredProviderModels } from '../functions/findStaleConfiguredProviderModels';
import { isProviderModelRegistered } from '../functions/isProviderModelRegistered';
import { projectProviderAccountModelDefinition } from '../functions/projectProviderAccountModelDefinition';
import { resolveConfiguredProviderMember } from '../functions/resolveConfiguredProviderMember';
import { resolveProviderOnboardingAuthMethod } from '../functions/resolveProviderOnboardingAuthMethod';

const logger = getLogger('ProviderOnboarding');

interface SynchronizationDependencies {
  readonly providerCatalog: ProviderOnboardingCatalogPort;
  readonly providerAccounts: ProviderOnboardingAccountPort;
  readonly providerConfigurations: ProviderOnboardingConfigurationPort;
  readonly accountModels: ProviderOnboardingAccountModelDiscoveryPort;
  readonly modelCatalog: ProviderOnboardingModelCatalogPort;
  readonly modelRemoval: ProviderOnboardingModelRemovalPort;
  registerDirectProviderModel(
    command: DirectProviderModelRegistrationCommand,
    model: ProviderModelDefinition
  ): Promise<DirectProviderModelRegistrationResponse>;
  refreshRegisteredProviderModel(
    connection: ProviderConnectionDefinition,
    model: ProviderModelDefinition,
    existing: ModelConfig
  ): Promise<boolean>;
}

/** 账号目录拥有可见模型集合；注册、刷新、移除通过各自的正式持久化入口执行。 */
export async function synchronizeConnectedProviderModels(
  providerConnectionDefinitionId: string,
  dependencies: SynchronizationDependencies,
  signal?: AbortSignal
): Promise<void> {
  signal?.throwIfAborted();
  const catalogEntry = dependencies.providerCatalog.getConnection(
    providerConnectionDefinitionId
  );
  if (!catalogEntry) {
    throw new ProviderOnboardingError(
      'provider_onboarding.provider_not_found',
      'Provider 不存在',
      404
    );
  }
  const { provider, connection } = catalogEntry;
  if (
    connection.kind !== 'direct' ||
    connection.model_discovery !== 'account_catalog' ||
    resolveProviderOnboardingAuthMethod(connection) !== 'provider_account'
  ) {
    throw new ProviderOnboardingError(
      'provider_onboarding.provider_not_supported',
      '当前同步入口只接受已授权的账号型 Provider',
      400
    );
  }
  const providerAccountId = dependencies.providerAccounts.findConnectedAccountId(connection.id);
  if (!providerAccountId) {
    throw new ProviderOnboardingError(
      'provider_onboarding.authorization_required',
      `请先完成 ${connection.display_name} 登录`,
      400
    );
  }

  const providerModels = (
    await dependencies.accountModels.discoverModels(connection.id, providerAccountId, signal)
  ).map(projectProviderAccountModelDefinition);
  signal?.throwIfAborted();
  let registeredModelCount = 0;
  let updatedModelCount = 0;
  let existingModelCount = 0;
  let skippedUnadmittedModelCount = 0;
  logger.info('provider_model_synchronization.started', {
    provider_definition_id: provider.id,
    provider_connection_definition_id: connection.id,
    discovered_model_count: providerModels.length,
  });
  for (const providerModel of providerModels) {
    // 不取消进行中的 durable 提交；只在两个完整模型操作之间停止。
    signal?.throwIfAborted();
    const configuredProvider =
      dependencies.providerConfigurations.getByProviderConnectionDefinitionId(connection.id);
    const configuredModel = configuredProvider?.models.find(
      model => model.provider_model_id === providerModel.id
    );
    if (configuredModel) {
      const member = resolveConfiguredProviderMember(
        configuredModel,
        dependencies.modelCatalog
      );
      // 停用的成员保留归属：同步不改写它，也不能当成未注册再建一条重复的 ModelConfig。
      if (member.kind === 'unadmitted') {
        skippedUnadmittedModelCount += 1;
        continue;
      }
      if (await dependencies.refreshRegisteredProviderModel(connection, providerModel, member.model)) {
        updatedModelCount += 1;
      }
      existingModelCount += 1;
      continue;
    }
    await dependencies.registerDirectProviderModel(
      {
        provider_connection_definition_id: connection.id,
        provider_model_id: providerModel.id,
      },
      providerModel
    );
    // 单模型 use case 会容忍归属提交失败并留给启动恢复；批量同步不能在身份未提交时继续创建第二条 endpoint。
    if (
      !isProviderModelRegistered(
        dependencies.providerConfigurations.getByProviderConnectionDefinitionId(connection.id),
        providerModel.id
      )
    ) {
      throw new ProviderOnboardingError(
        'provider_onboarding.registration_failed',
        'Provider 模型归属尚未完成，将在下次启动时恢复',
        500
      );
    }
    registeredModelCount += 1;
  }
  const staleModels = findStaleConfiguredProviderModels(
    dependencies.providerConfigurations.getByProviderConnectionDefinitionId(connection.id),
    providerModels
  );
  let removedModelCount = 0;
  for (const staleModel of staleModels) {
    signal?.throwIfAborted();
    const member = resolveConfiguredProviderMember(staleModel, dependencies.modelCatalog);
    // 停用的成员不在运行目录里，删除用例会报“模型不存在”；它由停用条目的删除入口处理，同步不替用户删。
    if (member.kind === 'unadmitted') {
      skippedUnadmittedModelCount += 1;
      continue;
    }
    await dependencies.modelRemoval.remove(staleModel.model_config_id);
    removedModelCount += 1;
  }
  logger.info('provider_model_synchronization.completed', {
    provider_definition_id: provider.id,
    provider_connection_definition_id: connection.id,
    registered_model_count: registeredModelCount,
    updated_model_count: updatedModelCount,
    existing_model_count: existingModelCount,
    removed_model_count: removedModelCount,
    skipped_unadmitted_model_count: skippedUnadmittedModelCount,
  });
}

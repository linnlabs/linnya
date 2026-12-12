import { customApiCatalogFailure } from '../functions/customApiCatalogFailure';
import { planCustomCapabilityProviderUpdate } from '../functions/planCustomCapabilityProviderUpdate';
import type {
  CustomApiProviderUpdateCommand,
  CustomCapabilityProviderUpdateCommand,
  CustomApiProviderUpdateResponse,
} from '@app/schemas/custom-api-onboarding';
import type { CustomApiOnboardingDependencies } from '../definitions/customApiOnboardingPorts';
import { planCustomApiProviderUpdate } from '../functions/planCustomApiProviderUpdate';

export async function updateCustomApiProvider(
  command: CustomApiProviderUpdateCommand | CustomCapabilityProviderUpdateCommand,
  dependencies: CustomApiOnboardingDependencies
): Promise<CustomApiProviderUpdateResponse> {
  const { modelCatalog, providerMembership, idFactory } = dependencies;
  const revision = modelCatalog.getUserRevision();
  const groups = modelCatalog.getCustomApiGroups();
  const models = modelCatalog.getModels();
  const endpoints = modelCatalog.getInferenceEndpoints();
  const endpointId = idFactory.create();
  // 对话分组允许修改格式；非对话连接的协议只能从已保存的 endpoint 确定。
  const language = 'api_format' in command;
  const plan = language
    ? planCustomApiProviderUpdate(
        command,
        groups,
        models,
        endpoints,
        modelId => providerMembership.getByModelConfigId(modelId) !== undefined,
        endpointId
      )
    : planCustomCapabilityProviderUpdate(command, groups, models, endpoints, endpointId);
  try {
    await dependencies.modelCatalog.rebindCustomApiGroup(
      command.current_provider_name,
      command.provider_name,
      plan.models,
      plan.endpoint,
      revision
    );
  } catch (error: unknown) {
    throw customApiCatalogFailure(
      error,
      'custom_api_onboarding.update_failed',
      language ? '自定义模型分组更新失败' : '连接保存失败，请重试'
    );
  }
  return { provider_name: command.provider_name, model_ids: plan.models.map(model => model.id) };
}

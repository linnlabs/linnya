import { customApiCatalogFailure } from '../functions/customApiCatalogFailure';
import { buildCustomCapabilityRegistration } from '../functions/buildCustomCapabilityRegistration';
import { assertCustomApiGroupModelKind } from '../functions/assertCustomApiGroupModelKind';
import type {
  CustomApiModelRegistrationCommand,
  CustomCapabilityModelCommand,
  CustomApiModelRegistrationResponse,
} from '@app/schemas/custom-api-onboarding';
import type { CustomApiOnboardingDependencies } from '../definitions/customApiOnboardingPorts';
import { planCustomApiModelRegistration } from '../functions/planCustomApiModelRegistration';

export async function registerCustomApiModels(
  command: CustomApiModelRegistrationCommand | CustomCapabilityModelCommand,
  dependencies: CustomApiOnboardingDependencies
): Promise<CustomApiModelRegistrationResponse> {
  const { modelCatalog, idFactory } = dependencies;
  const revision = modelCatalog.getUserRevision();
  const language = 'models' in command;
  const groups = modelCatalog.getCustomApiGroups();
  const endpoints = modelCatalog.getInferenceEndpoints();
  assertCustomApiGroupModelKind(
    command.provider_name,
    language ? undefined : command.api_format,
    groups,
    endpoints
  );
  const firstModelId = idFactory.create();
  const endpointResourceId = idFactory.create();
  const { registrations, preferences } = language
    ? planCustomApiModelRegistration(command, endpoints, {
        endpointResourceId,
        modelIds: command.models.map((_, index) =>
          index === 0 ? firstModelId : idFactory.create()
        ),
      })
    : {
        registrations: [
          buildCustomCapabilityRegistration(command, firstModelId, endpointResourceId),
        ],
        preferences: [],
      };
  try {
    // 两个持久化 owner 不能假装拥有分布式事务：先保存不可见的新 ID 偏好，
    // 再一次发布整批目录。目录失败只留下孤儿偏好，启动 reconcile 会清理它们。
    if (preferences.length > 0)
      await dependencies.modelPickerPreferences.setModelVisibilities(preferences);
    await dependencies.modelCatalog.registerCustomApiModels(
      command.provider_name,
      registrations,
      revision
    );
  } catch (error: unknown) {
    throw customApiCatalogFailure(
      error,
      'custom_api_onboarding.registration_failed',
      language ? '自定义 API 模型注册失败' : '模型保存失败，请检查连接配置'
    );
  }
  const ids = registrations.map(item => item.model.id);
  return { model_id: ids[0], ...(ids.length > 1 ? { model_ids: ids } : {}) };
}

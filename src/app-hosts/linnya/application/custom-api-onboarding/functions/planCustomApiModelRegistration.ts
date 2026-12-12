import { bindRegistrationEndpoint } from '../../model-onboarding';
import type { CustomApiModelRegistrationCommand } from '@app/schemas/custom-api-onboarding';
import type {
  InferenceEndpointSelection,
  InferenceEndpointView,
  UserModelRegistration,
} from 'src/domains/model-catalog';
import type { ModelPickerModelPreference } from 'src/domains/model-picker-preferences';
import { CustomApiOnboardingError } from '../definitions/customApiOnboardingError';
import { buildCustomApiModelRegistration } from './buildCustomApiModelRegistration';
import { findReusableCustomApiEndpoint } from './findReusableCustomApiEndpoint';
import { readCustomApiRuntimeBinding } from '../registry/customApiRuntimeBindingRegistry';

/** 连接复用、批内共享和显式选择在同一份纯计划中决定，执行层不逐项提交。 */
export function planCustomApiModelRegistration(
  command: CustomApiModelRegistrationCommand,
  endpoints: readonly InferenceEndpointView[],
  identities: { readonly modelIds: readonly string[]; readonly endpointResourceId: string }
): { registrations: UserModelRegistration[]; preferences: ModelPickerModelPreference[] } {
  const binding = readCustomApiRuntimeBinding(command.api_format);
  const reusable = command.api_key
    ? undefined
    : findReusableCustomApiEndpoint(endpoints, binding, command.base_url);
  if (!reusable && !command.api_key) {
    throw new CustomApiOnboardingError(
      'custom_api_onboarding.credential_required',
      '没有唯一可复用的连接，请填写 API Key',
      400
    );
  }
  const resourceId = reusable?.id ?? identities.endpointResourceId;
  const { endpointId, endpoint: firstEndpoint } = bindRegistrationEndpoint({
    binding: { ...binding, base_url: command.base_url },
    endpointResourceId: resourceId,
    reusableEndpoint: reusable,
    ...(command.api_key ? { credentialSecret: command.api_key } : {}),
  });
  // 新 Key 只随首条模型创建连接；同批其余模型引用同一个目录资源。
  const registrations = command.models.map((item, index) => {
    const endpoint: InferenceEndpointSelection =
      index === 0 ? firstEndpoint : { kind: 'existing', inference_endpoint_id: resourceId };
    return {
      model: buildCustomApiModelRegistration({
        modelId: identities.modelIds[index],
        endpointId,
        providerName: command.provider_name,
        baseUrl: command.base_url,
        model: item,
        binding,
      }),
      endpoint,
    };
  });
  const preferences = command.models.flatMap((item, index) =>
    item.picker_enabled === undefined
      ? []
      : [{ model_config_id: registrations[index].model.id, visible: item.picker_enabled }]
  );
  return { registrations, preferences };
}

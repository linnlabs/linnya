import type { ModelPickerProviderModel } from '@app/schemas/model-picker';
import {
  CUSTOM_CAPABILITY_API_FORMATS,
  type CustomCapabilityModelKind,
} from '@app/schemas/custom-api-onboarding';

/** 一个模型属于哪一类非对话模型；对话模型返回 undefined。 */
export function resolveCapabilityModelKind(
  model: Pick<ModelPickerProviderModel, 'capabilities'>
): CustomCapabilityModelKind | undefined {
  return CUSTOM_CAPABILITY_API_FORMATS.find(item => model.capabilities.includes(item.kind))?.kind;
}

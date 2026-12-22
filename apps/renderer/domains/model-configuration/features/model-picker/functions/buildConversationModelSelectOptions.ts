import type { ModelPickerMaterializedModel } from '@app/schemas/model-picker';

import type {
  BuildConversationModelSelectOptionsInput,
  BuildPurposeModelSelectOptionsInput,
  ConversationModelSelectOption,
} from '../definitions/conversationModelSelectOptions';
import { groupPickerModelsByBrand } from './groupPickerModelsByBrand';

function modelOption(
  model: ModelPickerMaterializedModel,
  unavailableLabel: string,
  displayName = model.display_name
): ConversationModelSelectOption {
  const unavailable = !model.runtime_available;
  return {
    value: model.model_config_id,
    text: displayName,
    disabled: unavailable,
    ...(unavailable ? { disabledReason: unavailableLabel } : {}),
  };
}

/**
 * 设置中的对话模型选择与输入框快捷菜单消费同一份 Host 来源事实和品牌分组规则。
 * 这里不读取 catalog_source、URL 或模型名称重新推断 Provider 归属。
 */
export function buildConversationModelSelectOptions(
  input: BuildConversationModelSelectOptionsInput
): ConversationModelSelectOption[] {
  return buildPurposeModelSelectOptions({ ...input, capability: 'chat' });
}

/** 具体用途只筛能力；Provider 分组与对话模型保持同一份 Host 来源事实。 */
export function buildPurposeModelSelectOptions(
  input: BuildPurposeModelSelectOptionsInput
): ConversationModelSelectOption[] {
  const snapshot = input.snapshot;
  if (!snapshot) return [];

  const options: ConversationModelSelectOption[] = [];
  const providers = groupPickerModelsByBrand(snapshot.providers, model =>
    model.capabilities.includes(input.capability)
  ).map(
    (brand): ConversationModelSelectOption => ({
      text: brand.displayName,
      shortcut: String(brand.models.length),
      children: brand.models.map(({ model, displayName }) =>
        modelOption(model, input.labels.unavailable, displayName)
      ),
    })
  );
  if (providers.length > 0) {
    options.push({ isGroup: true, label: input.labels.providerGroup }, ...providers);
  }

  const customModels = snapshot.custom_models
    .filter(model => model.capabilities.includes(input.capability))
    .map(model => modelOption(model, input.labels.unavailable));
  if (customModels.length > 0) {
    options.push({ isGroup: true, label: input.labels.customGroup }, ...customModels);
  }

  return options;
}

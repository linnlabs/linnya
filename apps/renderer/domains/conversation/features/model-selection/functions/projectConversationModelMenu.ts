import type { ModelPickerMaterializedModel } from '@app/schemas/model-picker';
import { groupPickerModelsByBrand } from '@/domains/model-configuration';

import type { ModelSelectOption } from '../../../definitions/modelSelectOption';
import {
  MANAGE_CONVERSATION_MODELS_VALUE,
  type ConversationModelMenuInput,
  type ConversationModelMenuProjection,
} from '../definitions/conversationModelMenu';
import { encodeConversationModelReasoningSelection } from './conversationModelReasoningSelection';

function attachReasoningMenu(
  option: ModelSelectOption,
  modelId: string,
  input: ConversationModelMenuInput
): ModelSelectOption {
  const efforts = input.reasoning.supportedEffortsByModelId[modelId] ?? [];
  if (efforts.length === 0) return option;

  const selectedEffort = input.currentModel?.id === modelId ? input.reasoning.currentEffort : null;
  const selectedEffortLabel = selectedEffort ? input.labels.reasoningEfforts[selectedEffort] : null;

  return {
    ...option,
    text: selectedEffortLabel ? `${option.text} · ${selectedEffortLabel}` : option.text,
    allowDirectSelect: true,
    children: [
      { isGroup: true, label: input.labels.reasoning },
      ...efforts.map(effort => ({
        value: encodeConversationModelReasoningSelection(modelId, effort),
        text: input.labels.reasoningEfforts[effort],
        selected: effort === selectedEffort,
      })),
    ],
  };
}

function modelOption(
  model: ModelPickerMaterializedModel,
  input: ConversationModelMenuInput,
  displayName = model.display_name
): ModelSelectOption {
  const imageBlocked = input.hasImageDrafts && !model.image_input;
  const unavailable = !model.runtime_available;
  return attachReasoningMenu(
    {
      value: model.model_config_id,
      text: displayName,
      disabled: imageBlocked || unavailable,
      disabledReason: imageBlocked
        ? input.labels.imageUnsupported
        : unavailable
          ? input.labels.unavailable
          : undefined,
    },
    model.model_config_id,
    input
  );
}

/** 当前模型即使被隐藏或暂不可用也要留在菜单里，用户才看得到自己选的是什么。 */
function isListed(
  model: ModelPickerMaterializedModel,
  sourceSelectable: boolean,
  currentModelId: string | undefined
): boolean {
  return (
    model.capabilities.includes('chat') &&
    ((sourceSelectable && model.picker_enabled && model.runtime_available) ||
      model.model_config_id === currentModelId)
  );
}

function appendDirectGroup(
  target: ModelSelectOption[],
  modelIds: Set<string>,
  label: string,
  models: readonly ModelPickerMaterializedModel[],
  input: ConversationModelMenuInput
): void {
  const options = models
    .filter(model => isListed(model, true, input.currentModel?.id))
    .map(model => modelOption(model, input));
  if (options.length === 0) return;
  target.push({ isGroup: true, label }, ...options);
  for (const option of options) {
    if (option.value) modelIds.add(option.value);
  }
}

function appendSeparator(target: ModelSelectOption[]): void {
  const last = target[target.length - 1];
  if (target.length > 0 && !last?.isSeparator) target.push({ isSeparator: true });
}

/**
 * 对话快捷选择器只投影 Host 已判定的来源、显隐与运行时可用性。
 * Provider 归属和自定义模型语义都不允许在 Renderer 再猜一次；
 * 品牌合并与同名后缀由 model-configuration 持有，与设置页同一份，这里只加对话特有的显隐、图片和思考强度。
 */
export function projectConversationModelMenu(
  input: ConversationModelMenuInput
): ConversationModelMenuProjection {
  const options: ModelSelectOption[] = [];
  const normalModelIds = new Set<string>();
  const snapshot = input.snapshot;

  const providerOptions = groupPickerModelsByBrand(
    snapshot?.providers ?? [],
    (model, connection) =>
      isListed(
        model,
        connection.picker_enabled && connection.credential_available,
        input.currentModel?.id
      )
  ).map((brand): ModelSelectOption => {
    for (const { model } of brand.models) normalModelIds.add(model.model_config_id);
    return {
      text: brand.displayName,
      shortcut: String(brand.models.length),
      children: brand.models.map(({ model, displayName }) =>
        modelOption(model, input, displayName)
      ),
    };
  });
  if (providerOptions.length > 0) {
    options.push({ isGroup: true, label: input.labels.provider }, ...providerOptions);
  }

  if (snapshot) {
    appendDirectGroup(options, normalModelIds, input.labels.custom, snapshot.custom_models, input);
  }

  if (input.currentModel && !normalModelIds.has(input.currentModel.id)) {
    const imageBlocked = input.hasImageDrafts && !input.currentModel.imageInput;
    const currentOption = attachReasoningMenu(
      {
        value: input.currentModel.id,
        text: input.currentModel.displayName,
        disabled: imageBlocked,
        disabledReason: imageBlocked ? input.labels.imageUnsupported : undefined,
      },
      input.currentModel.id,
      input
    );
    options.unshift({ isSeparator: true });
    options.unshift({ ...currentOption, shortcut: input.labels.current });
  }

  appendSeparator(options);
  options.push({ value: MANAGE_CONVERSATION_MODELS_VALUE, text: input.labels.manage });

  return { options };
}

import type { ModelPickerSnapshot } from '@app/schemas/model-picker';

import { groupPickerModelsByBrand } from './groupPickerModelsByBrand';

export interface ConversationModelStatus {
  readonly available: boolean;
  readonly displayName: string | null;
}

/**
 * 查询某个对话模型在当前选择器快照里的可用性与带连接后缀的显示名。
 * 对话接手固定模型、定时任务固定模型共用同一份判定，避免各自遍历 provider / custom_models。
 */
export function resolveConversationModelStatus(
  snapshot: ModelPickerSnapshot,
  modelConfigId: string,
): ConversationModelStatus {
  const names = listConversationModelNames(snapshot);
  for (const provider of snapshot.providers) {
    const matched = provider.models.find(
      model => model.materialized
        && model.model_config_id === modelConfigId
        && model.capabilities.includes('chat'),
    );
    if (matched) {
      return {
        available: provider.credential_available && matched.runtime_available,
        displayName: names.get(modelConfigId) ?? matched.display_name,
      };
    }
  }
  const custom = snapshot.custom_models.find(
    model => model.model_config_id === modelConfigId && model.capabilities.includes('chat'),
  );
  if (custom) {
    return {
      available: custom.runtime_available,
      displayName: names.get(modelConfigId) ?? custom.display_name,
    };
  }
  return { available: false, displayName: null };
}

/**
 * 对话模型 ID 到菜单显示名的对照。
 * 只显示一个已选模型的地方（例如定时任务详情）也要带连接后缀，否则和选择时看到的名称对不上。
 */
export function listConversationModelNames(
  snapshot: ModelPickerSnapshot | null
): ReadonlyMap<string, string> {
  if (!snapshot) return new Map();
  const isConversationModel = (model: { readonly capabilities: readonly string[] }): boolean =>
    model.capabilities.includes('chat');
  return new Map([
    ...groupPickerModelsByBrand(snapshot.providers, isConversationModel).flatMap(brand =>
      brand.models.map(({ model, displayName }) => [model.model_config_id, displayName] as const)
    ),
    ...snapshot.custom_models
      .filter(isConversationModel)
      .map(model => [model.model_config_id, model.display_name] as const),
  ]);
}

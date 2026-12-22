import type { ModelPickerSnapshot } from '@app/schemas/model-picker';

import { groupPickerModelsByBrand } from './groupPickerModelsByBrand';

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

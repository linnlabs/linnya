import type { ModelPickerSnapshot } from '@app/schemas/model-picker';

/**
 * 用户在“对话模型”页关掉的模型：模型自身关闭，或它所属的 Provider 整个关闭。
 * 只看用户的显隐偏好；凭据缺失、运行不可用属于另一类事实，不在这里合并。
 * 快照还没读到时返回空集合，调用方按“没有隐藏偏好”处理。
 */
export function listPickerHiddenModelIds(
  snapshot: ModelPickerSnapshot | null
): ReadonlySet<string> {
  const hidden = new Set<string>();
  if (!snapshot) return hidden;
  for (const provider of snapshot.providers) {
    for (const model of provider.models) {
      if (model.materialized && (!provider.picker_enabled || !model.picker_enabled)) {
        hidden.add(model.model_config_id);
      }
    }
  }
  const customModels = [
    ...snapshot.custom_models,
    ...(snapshot.custom_providers ?? []).flatMap(group => group.models),
  ];
  for (const model of customModels) {
    if (!model.picker_enabled) hidden.add(model.model_config_id);
  }
  return hidden;
}

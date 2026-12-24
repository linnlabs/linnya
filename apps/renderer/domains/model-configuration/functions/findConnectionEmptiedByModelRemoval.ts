import type { ModelPickerSnapshot } from '@app/schemas/model-picker';

/**
 * 删除这个模型后会变空的非对话连接，返回它的分组名。
 *
 * 图片、嵌入等接口不提供模型列表，空连接没有任何用处，却会把地址和密钥留在本机；
 * 因此删掉最后一个模型时连同连接一起删。对话分组可以重新同步模型，保留空分组。
 */
export function findConnectionEmptiedByModelRemoval(
  snapshot: ModelPickerSnapshot | null,
  modelId: string
): string | null {
  const group = snapshot?.custom_providers?.find(candidate =>
    candidate.models.some(model => model.model_config_id === modelId)
  );
  if (!group?.capability_api_format) return null;
  return group.models.length === 1 && group.unadmitted_models.length === 0
    ? group.provider_name
    : null;
}

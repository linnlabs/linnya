import { SemanticLayerError, semanticNameKey } from '@app/schemas/semantic-field-values';

/** 工作区裸名保留给全局定义，避免新建、删除同名字段后，旧命令悄悄作用于其他文档的字段。 */
export function findWorkspaceDefinition<T extends { id: string; name: string; localName?: true }>(
  items: readonly T[],
  raw: string,
  scope: 'workspace' | 'object' = 'workspace'
) {
  const byId = items.find(item => item.id === raw);
  if (byId) return byId;
  let key: string;
  try {
    key = semanticNameKey(raw);
  } catch {
    return undefined;
  }
  const named = items.filter(item => semanticNameKey(item.name) === key);
  const global = scope === 'workspace' ? named.filter(item => !item.localName) : [];
  const candidates = global.length ? global : named;
  if (candidates.length > 1)
    throw new SemanticLayerError('name_conflict', `存在多个名为“${raw}”的字段，请指定字段 ID`, {
      candidates: candidates.map(({ id, name }) => ({ id, name })),
    });
  const field = candidates[0];
  if (scope === 'workspace' && field?.localName) throw new SemanticLayerError('unknown_property',
    `“${raw}”是局部字段，请指定字段 ID ${field.id}`);
  return field;
}

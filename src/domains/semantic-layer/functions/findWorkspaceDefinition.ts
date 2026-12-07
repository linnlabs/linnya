import { SemanticLayerError, semanticNameKey } from '@app/schemas/semantic-field-values';

/** 工作区命令可以用 ID 访问所有定义。独立副本的列名只在表内有效，不能截获原字段的按名操作。 */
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
  const candidates = items.filter(
    item => (scope === 'object' || !item.localName) && semanticNameKey(item.name) === key
  );
  if (candidates.length > 1)
    throw new SemanticLayerError('name_conflict', `有多个字段叫“${raw}”，请指定字段 ID`, {
      candidates: candidates.map(({ id, name }) => ({ id, name })),
    });
  return candidates[0];
}

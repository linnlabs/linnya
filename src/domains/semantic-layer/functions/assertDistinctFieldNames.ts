import { SemanticLayerError, semanticNameKey } from '@app/schemas/semantic-field-values';

type NamedField = { readonly id: string; readonly name: string };

/** 同一字段可由多个标签带入。只有同名指向不同身份时，名字才无法用作键。 */
export function assertDistinctFieldNames(fields: Iterable<NamedField>): void {
  const byName = new Map<string, Map<string, NamedField>>();
  for (const field of fields) {
    const key = semanticNameKey(field.name);
    const group = byName.get(key);
    if (group) group.set(field.id, field);
    else byName.set(key, new Map([[field.id, field]]));
  }
  const candidates = [...byName.values()].filter(group => group.size > 1)
    .flatMap(group => [...group.values()].map(({ id, name }) => ({ id, name })));
  if (candidates.length) throw new SemanticLayerError('name_conflict', '有多个字段使用同一名称', { candidates });
}

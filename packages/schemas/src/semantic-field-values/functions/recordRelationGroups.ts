import type { SemanticTarget } from '../definitions/structuredSemanticValue';

import type { RecordRelationGroupKey } from '../definitions/recordQuery';
export function relationGroupIdentity(key: RecordRelationGroupKey | null) {
  return key === null ? 'null' : JSON.stringify('id' in key ? [key.kind, key.id] : [key.kind]);
}
export interface RelationGroupMember {
  source: string;
  target: SemanticTarget | null;
}
/** 同一来源可以引用多个不可见目标，只在「目标不可用」组计一次。名称只在确认可见后读取。 */
export function collectRelationGroups(
  members: Iterable<RelationGroupMember>,
  visible: (ref: SemanticTarget) => boolean,
  label: (ref: SemanticTarget) => string | null
) {
  type Entry = { key: RecordRelationGroupKey | null; count: number; label?: string | null };
  const targets = new Map<string, Entry>();
  const unavailable: Entry = { key: { kind: 'unavailable' }, count: 0 };
  const unavailableSources = new Set<string>();
  for (const { source, target } of members) {
    const identity = relationGroupIdentity(target);
    let entry = targets.get(identity);
    if (!entry) {
      entry =
        target && !visible(target)
          ? unavailable
          : { key: target, count: 0, ...(target ? { label: label(target) } : {}) };
      targets.set(identity, entry);
    }
    if (entry === unavailable) {
      if (unavailableSources.has(source)) continue;
      unavailableSources.add(source);
    }
    entry.count++;
  }
  return [...new Set(targets.values())].sort((a, b) => {
    if (a.count !== b.count) return b.count - a.count;
    const left = relationGroupIdentity(a.key),
      right = relationGroupIdentity(b.key);
    return left < right ? -1 : Number(left > right);
  });
}

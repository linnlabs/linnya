import type { SemanticValue } from '../definitions/semanticFieldValue';

/** 行和文档可能同 ID。只替换本次确实复制的目标；历史上已经消失的目标仍保留身份。 */
export function copyRecordValue(
  value: SemanticValue,
  from: string,
  to: string,
  rows: ReadonlyMap<string, string>
): SemanticValue {
  if (typeof value !== 'object' || !('kind' in value) || value.kind !== 'relation') return value;
  return {
    kind: 'relation',
    targets: value.targets.map(target => ({
      kind: target.kind,
      id:
        target.kind === 'record'
          ? (rows.get(target.id) ?? target.id)
          : target.id === from
            ? to
            : target.id,
    })),
  };
}

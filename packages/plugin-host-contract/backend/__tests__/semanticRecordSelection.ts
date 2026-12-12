import { hostFileLocatorName } from '@app/schemas/file-locator';
import {
  compileRecordWhere,
  type SemanticTarget,
  foldRecordText,
  recordGroupField,
  recordOperand,
  semanticInstantMillis,
  validateRecordCondition,
  validateRecordGroupKey,
  type RecordQueryField,
  type SemanticValueType,
} from '@app/schemas/semantic-field-values';
import type {
  SemanticRecord,
  SemanticRecordCondition,
  SemanticRecordGroupKey,
  SemanticRecordSelection,
  SemanticRecordValue,
} from '../semanticRecords.ts';

export function valueAt(row: SemanticRecord, id: string): SemanticRecordValue | undefined {
  return Object.prototype.hasOwnProperty.call(row.values, id) ? row.values[id] : undefined;
}
export function relationTargets(value: SemanticRecordValue | undefined) {
  return typeof value === 'object' && 'kind' in value && value.kind === 'relation'
    ? value.targets
    : [];
}
export function scalarValue(value: SemanticRecordValue | undefined, field: RecordQueryField) {
  if (typeof value === 'object' && 'kind' in value && value.kind === 'files')
    return value.locators.length ? foldRecordText(hostFileLocatorName(value.locators[0])) : null;
  if (typeof value === 'object' && 'kind' in value && value.kind === 'schedule') return value.nextAt;
  if (typeof value === 'string') {
    if (field.valueType === 'datetime') return semanticInstantMillis(value);
    return field.valueType === 'text' || field.valueType === 'url' ? foldRecordText(value) : value;
  }
  return typeof value === 'number' || typeof value === 'boolean' ? Number(value) : null;
}
export function groupKeys(
  value: SemanticRecordValue | undefined,
  field: RecordQueryField
): readonly Exclude<SemanticRecordGroupKey,object>[] {
  if (typeof value === 'boolean') return [value];
  if (typeof value === 'object' && !('kind' in value)) return value.length ? value : [null];
  return [scalarValue(value, field)];
}
export interface MemoryQuerySchema {
  field(id: string, inferred?: SemanticValueType): RecordQueryField;
  available(id: string, container: string): boolean;
  targetActive(target: SemanticTarget, fieldId:string): boolean;
  label(target:SemanticTarget, fieldId?:string): string|null;
}
function matches(
  value: SemanticRecordValue | undefined,
  field: RecordQueryField,
  t: SemanticRecordCondition
): boolean {
  const key = scalarValue(value, field);
  switch (t.kind) {
    case 'due':
      return typeof key === 'number' && key <= t.asOf;
    case 'checked':
      return (key ?? 0) === Number(t.value);
    case 'equals':
      return key === recordOperand(field, t.value);
    case 'not_equals':
      return key !== recordOperand(field, t.value);
    case 'between':
      return (
        key !== null && key >= recordOperand(field, t.min) && key <= recordOperand(field, t.max)
      );
    case 'lt':
      return key !== null && key < recordOperand(field, t.value);
    case 'gt':
      return key !== null && key > recordOperand(field, t.value);
    case 'empty':
      return value === undefined;
    case 'not_empty':
      return value !== undefined;
    case 'contains':
    case 'not_contains':
      if (typeof value === 'object' && 'kind' in value && value.kind === 'files')
        return value.locators.some(locator => foldRecordText(hostFileLocatorName(locator)).includes(foldRecordText(t.value)));
      return (
        (typeof key === 'string' && key.includes(foldRecordText(t.value))) ===
        (t.kind === 'contains')
      );
    case 'any_of':
    case 'none_of':
      return (
        groupKeys(value, field).some(k => typeof k === 'string' && t.optionIds.includes(k)) ===
        (t.kind === 'any_of')
      );
    case 'references':
      return relationTargets(value).some(
        ref => ref.kind === t.target.kind && ref.id === t.target.id
      );
    case 'actor_is':
      return (
        typeof value === 'object' &&
        'kind' in value &&
        value.kind === 'actor' &&
        value.actor.kind === t.actor.kind &&
        (!('id' in t.actor) || ('id' in value.actor && value.actor.id === t.actor.id))
      );
  }
}
export function selectedRows(
  rows: Iterable<SemanticRecord>,
  query: SemanticRecordSelection,
  schema: MemoryQuerySchema
) {
  const test = compileRecordWhere<(row: SemanticRecord) => boolean>(
    query.where,
    t => {
      const sample = 'value' in t ? t.value : undefined;
      const inferred =
        t.kind === 'references'
          ? 'object_refs'
          : typeof sample === 'number'
            ? 'number'
            : typeof sample === 'boolean'
              ? 'checkbox'
              : 'text';
      const field = schema.field(t.fieldId, inferred);
      validateRecordCondition(field, t);
      return row =>
        schema.available(t.fieldId, row.containerId) && matches(valueAt(row, t.fieldId), field, t);
    },
    (kind, parts) => row => (kind === 'all' ? parts.every(p => p(row)) : parts.some(p => p(row)))
  );
  const group = query.group;
  const field = group && recordGroupField(schema.field(group.fieldId));
  if (field && group) validateRecordGroupKey(field, group.key);
  function inGroup(row:SemanticRecord) {
    if (!field || !group) return true;
    const value = valueAt(row,group.fieldId);
    if (field.valueType !== 'object_refs') return (group.key === null || typeof group.key !== 'object') && groupKeys(value,field).includes(group.key);
    const targets = relationTargets(value);
    const key = group.key;
    if (key === null) return !targets.length;
    if (typeof key !== 'object') return false;
    if (key.kind === 'unavailable') return targets.some(target => !schema.targetActive(target,group.fieldId));
    return schema.targetActive(key,group.fieldId) && targets.some(target => target.kind === key.kind && target.id === key.id);
  }
  return Array.from(rows).filter(
    row =>
      !row.inTrash &&
      (query.containerId === undefined || row.containerId === query.containerId) &&
      test(row) &&
      inGroup(row)
  );
}

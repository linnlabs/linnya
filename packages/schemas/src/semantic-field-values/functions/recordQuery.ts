import { relationGroupIdentity } from './recordRelationGroups';
import { isSemanticCalendarDate, semanticInstantMillis } from '../../semantic-value-parsing';
import {
  SemanticLayerError,
  type SemanticPropertyDefinition,
} from '../definitions/semanticFieldValue';
import type {
  SemanticRecordGroupKey,
  SemanticRecordCondition,
  SemanticRecordQuery,
  SemanticRecordWhere,
} from '../definitions/recordQuery';
import { isStructuredStorage } from './normalizeSemanticValue';

export type RecordQueryField = Pick<SemanticPropertyDefinition, 'valueType' | 'options'>;
export type RecordQueryFields = (id: string) => RecordQueryField;
export function invalidRecordQuery(message: string): never {
  throw new SemanticLayerError('invalid_query', message);
}
export const foldRecordText = (text: string) => text.normalize('NFKC').toLowerCase();

export function recordSortFields(sort: SemanticRecordQuery['sort'], field: RecordQueryFields) {
  const fields = sort.kind === 'manual' ? [] : sort.kind === 'field' ? [sort] : sort.fields;
  if (sort.kind === 'fields' && (!fields.length || fields.length > 3))
    invalidRecordQuery('排序需要一至三个字段');
  for (const entry of fields) {
    const type = field(entry.fieldId).valueType;
    if (
      (isStructuredStorage(type) && type !== 'schedule' && type !== 'file_links') ||
      type === 'multi_select' ||
      !['asc', 'desc'].includes(entry.direction)
    )
      invalidRecordQuery('字段不能用于标量排序');
  }
  return fields;
}

/** 两个存储端先用同一份字段定义解释条件。日期时间转换成绝对时刻，选项始终按稳定身份比较。 */
export function recordOperand(
  field: RecordQueryField,
  value: string | number | boolean
): string | number {
  switch (field.valueType) {
    case 'text':
    case 'url':
      if (typeof value === 'string') return foldRecordText(value);
      break;
    case 'date':
      if (typeof value === 'string' && isSemanticCalendarDate(value)) return value;
      break;
    case 'datetime': {
      const ms = semanticInstantMillis(value);
      if (ms !== null) return ms;
      break;
    }
    case 'number':
      if (typeof value === 'number' && Number.isFinite(value)) return value;
      break;
    case 'schedule':
      if (typeof value === 'number' && Number.isSafeInteger(value)) return value;
      break;
    case 'checkbox':
      if (typeof value === 'boolean') return Number(value);
      break;
    case 'select':
      if (field.options.some(o => o.id === value) && typeof value === 'string') return value;
      break;
  }
  return invalidRecordQuery('比较值与字段存储类型不符');
}
export function validateRecordCondition(field: RecordQueryField, term: SemanticRecordCondition) {
  const type = field.valueType;
  const ordered = type === 'number' || type === 'date' || type === 'datetime';
  switch (term.kind) {
    case 'empty':
    case 'not_empty':
      return;
    case 'equals':
      recordOperand(field, term.value);
      return;
    case 'checked':
      if (type === 'checkbox' && typeof term.value === 'boolean') return;
      break;
    case 'not_equals':
      if (ordered || type === 'text' || type === 'url') {
        recordOperand(field, term.value);
        return;
      }
      break;
    case 'contains':
    case 'not_contains':
      if (type === 'text' || type === 'url' || (type === 'file_links' && term.kind === 'contains')) return;
      break;
    case 'gt':
    case 'lt':
      if (ordered || type === 'schedule') {
        recordOperand(field, term.value);
        return;
      }
      break;
    case 'due':
      if (type === 'schedule' && Number.isSafeInteger(term.asOf)) return;
      break;
    case 'between':
      if (ordered && recordOperand(field, term.min) <= recordOperand(field, term.max)) return;
      break;
    case 'any_of':
    case 'none_of':
      if (
        (type === 'select' || type === 'multi_select') &&
        term.optionIds.length &&
        term.optionIds.every(id => field.options.some(o => o.id === id))
      )
        return;
      break;
    case 'references':
      if (type === 'object_refs') return;
      break;
    case 'actor_is':
      if (type === 'actor') return;
      break;
  }
  invalidRecordQuery('该字段不支持这个条件或条件参数无效');
}

/** 旧数组即全部满足。根下只接一层子组，空的交集为真，空的并集为假。 */
export function compileRecordWhere<T>(
  where: SemanticRecordWhere | undefined,
  leaf: (term: SemanticRecordCondition) => T,
  combine: (kind: 'all' | 'any', parts: T[]) => T
): T {
  if (!where || !('terms' in where)) return combine('all', (where ?? []).map(leaf));
  return combine(
    where.kind,
    where.terms.map(term =>
      'terms' in term ? combine(term.kind, term.terms.map(leaf)) : leaf(term)
    )
  );
}

export function recordQueryIdentity(project: string, query: SemanticRecordQuery, membership?: string) {
  const condition = (term: SemanticRecordCondition) => {
    switch (term.kind) {
      case 'due':
        return JSON.stringify([term.kind,term.fieldId,term.asOf]);
      case 'references':
        return JSON.stringify([term.kind, term.fieldId, term.target.kind, term.target.id]);
      case 'actor_is':
        return JSON.stringify([
          term.kind,
          term.fieldId,
          term.actor.kind,
          'id' in term.actor ? term.actor.id : null,
        ]);
      case 'any_of':
      case 'none_of':
        return JSON.stringify([term.kind, term.fieldId, [...new Set(term.optionIds)].sort()]);
      case 'between':
        return JSON.stringify([term.kind, term.fieldId, term.min, term.max]);
      default:
        return JSON.stringify([term.kind, term.fieldId, 'value' in term ? term.value : null]);
    }
  };
  const filter = compileRecordWhere(query.where, condition, (kind, parts) =>
    JSON.stringify([kind, [...new Set(parts)].sort()])
  );
  const fields =
    query.sort.kind === 'manual'
      ? []
      : query.sort.kind === 'field'
        ? [query.sort]
        : query.sort.fields;
  return JSON.stringify([
    project,
    query.containerId,
    filter,
    query.group && [query.group.fieldId, query.group.key && typeof query.group.key === 'object' ? relationGroupIdentity(query.group.key) : query.group.key],
    fields.map(s => [s.fieldId, s.direction]),
    ...(membership === undefined ? [] : [membership]),
  ]);
}

export function recordGroupField(field: RecordQueryField) {
  if (isStructuredStorage(field.valueType) && field.valueType !== 'object_refs') invalidRecordQuery('分组需要标量或多选字段');
  return field;
}
export function validateRecordGroupKey(
  field: RecordQueryField,
  key: SemanticRecordGroupKey
) {
  recordGroupField(field);
  if (key === null) return;
  if (field.valueType === 'object_refs') {
    if (typeof key === 'object' && (key.kind === 'unavailable' ||
      ((key.kind === 'record' || key.kind === 'document') && typeof key.id === 'string' && key.id.length))) return;
    invalidRecordQuery('关系组键需要目标身份或不可用组');
  }
  if (typeof key === 'object') invalidRecordQuery('普通字段不能使用关系组键');
  if (
    field.valueType === 'multi_select' &&
    typeof key === 'string' &&
    field.options.some(option => option.id === key)
  )
    return;
  if (field.valueType === 'datetime') {
    if (typeof key === 'number' && Number.isSafeInteger(key)) return;
    invalidRecordQuery('时刻组键需要绝对毫秒');
  }
  if (
    (field.valueType === 'text' || field.valueType === 'url') &&
    typeof key === 'string' &&
    key !== foldRecordText(key)
  )
    invalidRecordQuery('文字组键须使用分组返回的折叠文字');
  recordOperand(field, key);
}
export function validateRecordSearch(
  search: { fieldIds: readonly string[]; text: string; fromIndex: number; limit: number },
  field: RecordQueryFields
) {
  if (
    !search.text.length ||
    !search.fieldIds.length ||
    !Number.isSafeInteger(search.fromIndex) ||
    search.fromIndex < 0 ||
    !Number.isSafeInteger(search.limit) ||
    search.limit <= 0
  )
    invalidRecordQuery('查找需要非空文字、字段和有效的页范围');
  for (const id of search.fieldIds)
    if (!['text', 'url'].includes(field(id).valueType)) invalidRecordQuery('查找仅支持文本和网址');
}

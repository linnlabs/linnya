import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type {
  SemanticRecord,
  SemanticRecordCursor,
  SemanticRecordLocation,
  SemanticRecordQuery,
  SemanticRecordValue,
  SemanticRecordWindowRequest,
  SemanticRecordWindowResult,
  SemanticRecordWindowVersion,
} from '../semanticRecords.ts';

import {
  recordQueryIdentity,
  collectRelationGroups,
  recordSortFields,
  validateRecordSearch,
  foldRecordText,
  recordGroupField,
  type RecordQueryField,
} from '@app/schemas/semantic-field-values';
import {
  groupKeys,
  relationTargets,
  scalarValue,
  selectedRows,
  valueAt,
  type MemoryQuerySchema,
} from './semanticRecordSelection.ts';
import type { SemanticRecordPort, SemanticRecordGroupKey } from '../semanticRecords.ts';

type SortValue = string | number | null;
/** 与 SQLite BINARY 一样按 UTF-8 字节排序，不受测试机语言影响。 */
function compareText(left: string, right: string): number {
  return Buffer.compare(Buffer.from(left), Buffer.from(right));
}

function compareValues(left: SortValue, right: SortValue, direction: number): number {
  if (left === right) return 0;
  if (left === null) return 1;
  if (right === null) return -1;
  if (typeof left === 'number') return direction * (typeof right === 'number' ? left - right : -1);
  return direction * (typeof right === 'number' ? 1 : compareText(left, right));
}

function sortValue(row: SemanticRecord, id: string, field: RecordQueryField) {
  const key = scalarValue(valueAt(row, id), field);
  if (field.valueType !== 'select' || key === null) return key;
  return field.options.findIndex(o => o.id === key);
}
export function sortedRecords(
  rows: Iterable<SemanticRecord>,
  query: SemanticRecordQuery,
  schema: MemoryQuerySchema
) {
  const fields = recordSortFields(query.sort, schema.field).map(s => ({
    ...s,
    field: schema.field(s.fieldId),
  }));
  return selectedRows(rows, query, schema).sort((a, b) => {
    for (const s of fields) {
      const cmp = compareValues(
        sortValue(a, s.fieldId, s.field),
        sortValue(b, s.fieldId, s.field),
        s.direction === 'asc' ? 1 : -1
      );
      if (cmp) return cmp;
    }
    return compareText(a.positionKey, b.positionKey) || compareText(a.id, b.id);
  });
}
export function findRecords(
  rows: Iterable<SemanticRecord>,
  schema: MemoryQuerySchema,
  query: SemanticRecordQuery,
  search: Parameters<SemanticRecordPort['find']>[1]
) {
  validateRecordSearch(search, schema.field);
  const ordered = sortedRecords(rows, query, schema);
  const needle = foldRecordText(search.text);
  const hits: number[] = [];
  for (
    let index = search.fromIndex;
    index < ordered.length && hits.length < search.limit;
    index++
  ) {
    if (
      search.fieldIds.some(id => {
        const value = valueAt(ordered[index], id);
        return typeof value === 'string' && foldRecordText(value).includes(needle);
      })
    )
      hits.push(index);
  }
  return hits;
}
export function groupRecords(
  rows: Iterable<SemanticRecord>,
  schema: MemoryQuerySchema,
  query: Parameters<SemanticRecordPort['groups']>[0],
  id: string, displayField?:string
) {
  const field = recordGroupField(schema.field(id));
  const selected = selectedRows(rows, query, schema);
  if (field.valueType === 'object_refs') {
    const members = selected.flatMap(row => {
      const refs = relationTargets(valueAt(row,id));
      return (refs.length ? refs : [null]).map(target => ({source:row.id,target}));
    });
    return collectRelationGroups(members,target => schema.targetActive(target,id),target => schema.label(target,displayField));
  }
  const counts = new Map<Exclude<SemanticRecordGroupKey,object>, number>();
  // 文字组键已折叠大小写，组名取原文；几种写法归在一组时取排序最前的一种，与正式实现一致。
  const isText = field.valueType === 'text' || field.valueType === 'url';
  const labels = new Map<Exclude<SemanticRecordGroupKey,object>, string>();
  for (const row of selected) {
    const value = valueAt(row, id);
    for (const key of groupKeys(value, field)) {
      counts.set(key, (counts.get(key) ?? 0) + 1);
      if (!isText || key === null || typeof value !== 'string') continue;
      const label = labels.get(key);
      if (label === undefined || value < label) labels.set(key, value);
    }
  }
  return [...counts]
    .map(([key, count]) => ({ key, count, ...(labels.has(key) ? { label: labels.get(key) } : {}) }))
    .sort(
      (a, b) =>
        b.count - a.count ||
        compareValues(
          typeof a.key === 'boolean' ? Number(a.key) : a.key,
          typeof b.key === 'boolean' ? Number(b.key) : b.key,
          1
        )
    );
}

function windowIdentity(rows: readonly SemanticRecord[], schema: MemoryQuerySchema, project: string, query: SemanticRecordQuery) {
  const group = query.group;
  if (typeof group?.key !== 'object' || group.key?.kind !== 'unavailable') return recordQueryIdentity(project,query);
  const ids = selectedRows(rows,{containerId:query.containerId,group},schema).map(row => row.id).sort();
  return recordQueryIdentity(project,query,createHash('sha256').update(JSON.stringify(ids)).digest('hex'));
}
export function locateRecord(
  rows: readonly SemanticRecord[],
  projectId: string,
  schema: MemoryQuerySchema,
  query: SemanticRecordQuery,
  version: SemanticRecordWindowVersion,
  index: number
): SemanticRecordLocation {
  if (!Number.isSafeInteger(index) || index < 0) return { kind: 'invalid_query' };
  const entries = sortedRecords(rows, query, schema);
  const cursor = entries[index]
    ? { queryKey: windowIdentity(rows,schema,projectId,query), version, key: entries[index].id }
    : null;
  return { kind: 'located', cursor, version };
}

export function recordWindow(
  rows: readonly SemanticRecord[],
  projectId: string,
  schema: MemoryQuerySchema,
  version: SemanticRecordWindowVersion,
  { query, limit, fieldIds, start }: SemanticRecordWindowRequest
): SemanticRecordWindowResult {
  if (!Number.isSafeInteger(limit) || limit <= 0) return { kind: 'invalid_query' };
  const boundQuery = windowIdentity(rows,schema,projectId,query);
  if (
    start &&
    start.kind !== 'last' &&
    (start.cursor.queryKey !== boundQuery || !isDeepStrictEqual(start.cursor.version, version))
  ) {
    return { kind: 'repaginate' };
  }
  const entries = sortedRecords(rows, query, schema);
  let from = 0;
  let to = entries.length;
  if (start?.kind === 'last') from = Math.max(0, to - limit);
  else if (start) {
    const index = entries.findIndex(entry => entry.id === start.cursor.key);
    if (index < 0) return { kind: 'repaginate' };
    if (start.kind === 'before') {
      to = index;
      from = Math.max(0, to - limit);
    } else from = start.kind === 'at' ? index : index + 1;
  }
  const page = entries.slice(from, Math.min(to, from + limit));
  const cursor = (entry: SemanticRecord | undefined): SemanticRecordCursor | null =>
    entry ? { queryKey: boundQuery, key: entry.id, version } : null;
  const projected = page.map(row => {
    const values = new Map<string, SemanticRecordValue>();
    for (const id of fieldIds) {
      const value = valueAt(row, id);
      if (value !== undefined) values.set(id, value);
    }
    return structuredClone({ ...row, values: Object.fromEntries(values) });
  });
  return {
    kind: 'page',
    version,
    rows: projected,
    first: cursor(page[0]),
    last: cursor(page[page.length - 1]),
    hasPrevious: from > 0,
    hasNext: from + page.length < entries.length,
  };
}

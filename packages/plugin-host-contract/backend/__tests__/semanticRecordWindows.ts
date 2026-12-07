import { isDeepStrictEqual } from 'node:util';
import type {
  SemanticRecord, SemanticRecordCondition, SemanticRecordCursor, SemanticRecordLocation, SemanticRecordQuery,
  SemanticRecordSelection, SemanticRecordValue, SemanticRecordWindowRequest, SemanticRecordWindowResult,
  SemanticRecordWindowVersion,
} from '../semanticRecords.ts';

export function valueAt(row: SemanticRecord, fieldId: string): SemanticRecordValue | undefined {
  return Object.prototype.hasOwnProperty.call(row.values, fieldId) ? row.values[fieldId] : undefined;
}

export function relationTargets(value: SemanticRecordValue | undefined) {
  return typeof value === 'object' && 'kind' in value && value.kind === 'relation' ? value.targets : [];
}

function fold(text: string): string {
  return text.normalize('NFKC').toLowerCase();
}

function matches(row: SemanticRecord, condition: SemanticRecordCondition): boolean {
  const value = valueAt(row, condition.fieldId);
  if (condition.kind === 'references') {
    return relationTargets(value).some(ref => ref.kind === condition.target.kind && ref.id === condition.target.id);
  }
  if (typeof value === 'string' && typeof condition.value === 'string') return fold(value) === fold(condition.value);
  return value === condition.value;
}

export function selectedRows(rows: Iterable<SemanticRecord>, query: SemanticRecordSelection): SemanticRecord[] {
  return Array.from(rows).filter(row => !row.inTrash && (query.containerId === undefined || row.containerId === query.containerId)
    && (query.where ?? []).every(condition => matches(row, condition)));
}

function queryKey(projectId: string, query: SemanticRecordQuery): string {
  // AND 条件的顺序和 DTO 的属性顺序都不改变查询身份。
  const conditions = (query.where ?? []).map(term => JSON.stringify(term.kind === 'references'
    ? [term.kind, term.fieldId, term.target.kind, term.target.id]
    : [term.kind, term.fieldId, typeof term.value === 'string' ? fold(term.value) : term.value]));
  const sort = query.sort.kind === 'manual' ? ['manual'] : ['field', query.sort.fieldId, query.sort.direction];
  return JSON.stringify([projectId, query.containerId, [...new Set(conditions)].sort(), sort]);
}

type SortValue = string | number | null;
interface Entry { row: SemanticRecord; value: SortValue }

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

function sorted(rows: Iterable<SemanticRecord>, query: SemanticRecordQuery): Entry[] | null {
  const entries: Entry[] = [];
  for (const row of selectedRows(rows, query)) {
    if (query.sort.kind === 'manual') {
      entries.push({ row, value: row.positionKey });
      continue;
    }
    const value = valueAt(row, query.sort.fieldId);
    if (typeof value === 'object') return null;
    entries.push({ row, value: typeof value === 'string' ? fold(value) : typeof value === 'boolean' ? Number(value) : value ?? null });
  }
  const direction = query.sort.kind === 'field' && query.sort.direction === 'desc' ? -1 : 1;
  return entries.sort((a, b) => compareValues(a.value, b.value, direction) || compareText(a.row.id, b.row.id));
}

function anchorKey({ row, value }: Entry): string {
  return JSON.stringify([value === null, value, row.id]);
}

export function locateRecord(rows: Iterable<SemanticRecord>, projectId: string, query: SemanticRecordQuery,
  version: SemanticRecordWindowVersion, index: number): SemanticRecordLocation {
  if (!Number.isSafeInteger(index) || index < 0) return { kind: 'invalid_query' };
  const entries = sorted(rows, query);
  if (!entries) return { kind: 'invalid_query' };
  const cursor = entries[index] ? { queryKey: queryKey(projectId, query), version, key: anchorKey(entries[index]) } : null;
  return { kind: 'located', cursor, version };
}

export function recordWindow(rows: Iterable<SemanticRecord>, projectId: string, version: SemanticRecordWindowVersion,
  { query, limit, fieldIds, start }: SemanticRecordWindowRequest): SemanticRecordWindowResult {
  if (!Number.isSafeInteger(limit) || limit <= 0) return { kind: 'invalid_query' };
  const boundQuery = queryKey(projectId, query);
  if (start && start.kind !== 'last' && (start.cursor.queryKey !== boundQuery || !isDeepStrictEqual(start.cursor.version, version))) {
    return { kind: 'repaginate' };
  }
  const entries = sorted(rows, query);
  if (!entries) return { kind: 'invalid_query' };
  let from = 0;
  let to = entries.length;
  if (start?.kind === 'last') from = Math.max(0, to - limit);
  else if (start) {
    const index = entries.findIndex(entry => anchorKey(entry) === start.cursor.key);
    if (index < 0) return { kind: 'repaginate' };
    if (start.kind === 'before') {
      to = index;
      from = Math.max(0, to - limit);
    } else from = start.kind === 'at' ? index : index + 1;
  }
  const page = entries.slice(from, Math.min(to, from + limit));
  const cursor = (entry: Entry | undefined): SemanticRecordCursor | null => entry
    ? { queryKey: boundQuery, key: anchorKey(entry), version } : null;
  const projected = page.map(({ row }) => {
    const values = new Map<string, SemanticRecordValue>();
    for (const id of fieldIds) {
      const value = valueAt(row, id);
      if (value !== undefined) values.set(id, value);
    }
    return structuredClone({ ...row, values: Object.fromEntries(values) });
  });
  return { kind: 'page', version, rows: projected, first: cursor(page[0]), last: cursor(page[page.length - 1]),
    hasPrevious: from > 0, hasNext: from + page.length < entries.length };
}

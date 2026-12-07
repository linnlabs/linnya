import { isStructuredStorage } from '@app/schemas/semantic-field-values';
import { prepareFieldOrder, recordFieldVisible, scalarKey, type RecordField } from './fieldOrder';
import { registerSemanticFold } from '../../../features/query/orchestration/runSemanticQuery';
import type Database from 'better-sqlite3';
import type { SemanticRecordCondition, SemanticRecordQuery, SemanticRecordWindowVersion } from '@linnya/plugin-host-contract/backend/semanticRecords';
import { isSemanticCalendarDate, semanticInstantMillis } from '../../../functions/semanticCalendar';

export interface RecordSegment {
  readonly from: string;
  readonly terms: readonly string[];
  readonly params: readonly (number | string)[];
  readonly key: string;
  readonly id: string;
  readonly desc: boolean;
  readonly empty: boolean;
}

export function createRecordSelection(db: Database.Database) {
  registerSemanticFold(db);
  const field = db.prepare<[string], RecordField>('SELECT value_type, options_json FROM semantic_properties WHERE id = ? AND deleted_at IS NULL');
  function filters(conditions: readonly SemanticRecordCondition[], rowId: string) {
    const terms: string[] = [];
    const params: (string | number)[] = [];
    for (const condition of conditions) {
      const property = field.get(condition.fieldId);
      if (!property) return null;
      if (condition.kind === 'references') {
        if (property.value_type !== 'object_refs') return null;
        terms.push(`${recordFieldVisible(rowId)} AND ${rowId} IN (SELECT source_id FROM semantic_relations
          WHERE target_kind=? AND target_id=? AND field_id=? AND source_kind='record')`);
        params.push(condition.fieldId,condition.target.kind,condition.target.id,condition.fieldId);
        continue;
      }
      if (isStructuredStorage(property.value_type)) return null;
      const value = condition.value;
      const expected = property.value_type === 'number' ? 'number' : property.value_type === 'checkbox' ? 'boolean' : 'string';
      if (typeof value !== expected || property.value_type === 'multi_select') return null;
      if (property.value_type === 'date' && (typeof value !== 'string' || !isSemanticCalendarDate(value))) return null;
      if (property.value_type === 'select' && !db.prepare("SELECT 1 FROM json_each(?) WHERE value ->> '$.id' = ?")
        .get(property.options_json, value)) return null;
      const normalized = property.value_type === 'datetime' ? semanticInstantMillis(value)
        : typeof value === 'string' && (property.value_type === 'text' || property.value_type === 'url')
          ? value.normalize('NFKC').toLowerCase() : typeof value === 'boolean' ? Number(value) : value;
      if (normalized === null) return null;
      const key = scalarKey(property.value_type, '(v.property_values ->> ?)');
      terms.push(`${recordFieldVisible(rowId)} AND EXISTS (SELECT 1 FROM semantic_object_values v
        WHERE v.object_kind='record' AND v.object_id=${rowId} AND ${key} = ?)`);
      params.push(condition.fieldId, `$.${JSON.stringify(condition.fieldId)}`, normalized);
    }
    return { terms, params };
  }
  function manual(query: Pick<SemanticRecordQuery, 'containerId' | 'where'>): RecordSegment | null {
    const where = filters(query.where ?? [], 'r.id');
    return where && { from: 'semantic_records r', terms: ['r.container_id = ?', 'r.deleted_at IS NULL', ...where.terms],
      params: [query.containerId, ...where.params], key: 'r.position_key', id: 'r.id', desc: false, empty: false };
  }
  function segments(query: SemanticRecordQuery, version: SemanticRecordWindowVersion): RecordSegment[] | null {
    const all = manual(query);
    if (!all) return null;
    if (query.sort.kind === 'manual') return [all];
    const { fieldId, direction } = query.sort;
    const property = field.get(fieldId);
    const where = filters(query.where ?? [], 's.id');
    if (!property || isStructuredStorage(property.value_type) || property.value_type === 'multi_select' || !where) return null;
    prepareFieldOrder(db, query.containerId, fieldId, property, version);
    return [false, true].map(empty => ({ from: 'temp.semantic_window_order s',
      terms: ['s.container_id = ?', 's.deleted_at IS NULL', `s.missing = ${Number(empty)}`, ...where.terms],
      params: [query.containerId, ...where.params], id: 's.id', key: 's.sort_value', desc: !empty && direction === 'desc', empty }));
  }
  return { manual, segments };
}

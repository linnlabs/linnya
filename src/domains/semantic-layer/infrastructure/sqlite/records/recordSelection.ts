import type Database from 'better-sqlite3';
import {
  invalidRecordQuery,
  recordSortFields,
  type RecordQueryField,
  type SemanticRecordSelection,
  type SemanticRecordQuery,
} from '@app/schemas/semantic-field-values';
import type { SemanticRecordWindowVersion } from '@linnya/plugin-host-contract/backend/semanticRecords';
import { registerSemanticFold } from '../../../features/query/orchestration/runSemanticQuery';
import { positionOrder, prepareFieldOrder } from './fieldOrder';
import { recordFilters } from './recordPredicates';

import type { createRecordRelationGroups } from './relationGroups';

export function createRecordSelection(db: Database.Database, relations: () => ReturnType<typeof createRecordRelationGroups>) {
  registerSemanticFold(db);
  const definition = db.prepare<
    [string],
    { valueType: RecordQueryField['valueType']; options_json: string }
  >(
    'SELECT value_type AS valueType,options_json FROM semantic_properties WHERE id=? AND deleted_at IS NULL'
  );
  // 定义缓存只活在一次查询的读快照里；另一连接编辑选项后，下一次查询立即采用新次序。
  const cache = new Map<string, RecordQueryField>();
  function field(id: string): RecordQueryField {
    const cached = cache.get(id);
    if (cached) return cached;
    const row = definition.get(id);
    if (!row) return invalidRecordQuery('没有该字段的活动定义');
    const result: RecordQueryField = {
      valueType: row.valueType,
      options: JSON.parse(row.options_json),
    };
    cache.set(id, result);
    return result;
  }
  function select(
    query: SemanticRecordSelection & { containerId: string },
    sort?: SemanticRecordQuery['sort'],
    mark?: SemanticRecordWindowVersion
  ) {
    const fields = sort && recordSortFields(sort, field);
    const indexed = fields?.length && mark
      ? prepareFieldOrder(db, query.containerId, fields, field, mark)
      : null;
    const order = indexed?.order ?? positionOrder;
    const filters = recordFilters(query, field, 'r.id', (id,key) => relations().filter(query.containerId,id,key));
    return {
      membership: filters.membership,
      from: `FROM ${indexed ? `temp.${indexed.table}` : 'semantic_records'} r WHERE r.container_id=? AND r.deleted_at IS NULL AND ${filters.sql}`,
      params: [query.containerId, ...filters.params],
      order,
    };
  }
  return { select, field };
}

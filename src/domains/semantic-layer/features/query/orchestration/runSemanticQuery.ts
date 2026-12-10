import { hostFileLocatorName } from '@app/schemas/file-locator';
import {findWorkspaceDefinition} from '../../../functions/findWorkspaceDefinition';
import { readSemanticValueRows } from '../../../infrastructure/sqlite/records/referenceValues';
import type Database from 'better-sqlite3';

import type { SemanticTagDefinition } from '../../../definitions/semanticLayer';
import { semanticInstantMillis } from '../../../functions/semanticCalendar';
import { compileSemanticQuery, type SemanticQueryDefinitions } from '../functions/compileSemanticQuery';
import type { SemanticQuery, SemanticQueryGroup, SemanticQueryResult, SemanticQueryRow } from '../definitions/semanticQuery';

const registered = new WeakSet<Database.Database>();

/** 注册查询使用的确定性函数；文本按名称规则折叠，带偏移的时刻与写入使用同一解析。 */
export function registerSemanticFold(db: Database.Database): void {
  if (registered.has(db)) return;
  db.function('semantic_fold', { deterministic: true }, (value: unknown) =>
    typeof value === 'string' ? value.normalize('NFKC').toLowerCase() : value);
  db.function('semantic_file_name', { deterministic: true }, (value: unknown) =>
    typeof value === 'string' ? hostFileLocatorName(value).normalize('NFKC').toLowerCase() : null);
  db.function('semantic_instant_ms', { deterministic: true }, semanticInstantMillis);
  registered.add(db);
}

interface Row {
  readonly id: string;
  readonly name: string;
  readonly type: string;
  readonly created_at: number;
  readonly updated_at: number;
  readonly revision: number;
  readonly property_values: string | null;
  readonly tag_ids: string;
}

function visibleValues(tagIds: readonly string[], all: Readonly<Record<string, unknown>>, tags: readonly SemanticTagDefinition[]) {
  const fields = new Set(tags.filter(tag => tagIds.includes(tag.id)).flatMap(tag => tag.fields.map(field => field.propertyId)));
  return Object.fromEntries(Object.entries(all).filter(([id]) => fields.has(id)));
}

/** 只读执行：语句经 better-sqlite3 确认是只读的才运行。 */
function readonly<T>(db: Database.Database, sql: string) {
  const statement = db.prepare<unknown[], T>(sql);
  if (!statement.readonly) throw new Error('语义查询只允许只读语句');
  return statement;
}

export function runSemanticQuery(
  db: Database.Database,
  query: SemanticQuery,
  definitions: SemanticQueryDefinitions
): SemanticQueryResult {
  // 取文档、引用列表和计数共用读快照，写入方可以同时在另一连接提交。
  return db.transaction(readQuerySnapshot).deferred(db,query,definitions);
}

function readQuerySnapshot(db: Database.Database, query: SemanticQuery, definitions: SemanticQueryDefinitions): SemanticQueryResult {
  registerSemanticFold(db);
  const compiled = compileSemanticQuery(query, definitions);
  const rows = readonly<Row>(db, `
    SELECT node.id, node.name, node.type, node.created_at, node.updated_at,
      COALESCE(value.revision, 0) AS revision, json(value.property_values) AS property_values,
      (SELECT json_group_array(tag_id) FROM (
        SELECT object_tag.tag_id FROM semantic_object_tags object_tag
        JOIN semantic_tags tag ON tag.id = object_tag.tag_id AND tag.deleted_at IS NULL
        WHERE object_tag.object_kind = 'document' AND object_tag.object_id = node.id
        ORDER BY object_tag.created_at, object_tag.tag_id
      )) AS tag_ids
    ${compiled.from}
    ORDER BY ${compiled.orderBy}
    LIMIT ?
  `).all(...compiled.params, ...compiled.orderParams, compiled.limit);
  const total = readonly<{ total: number }>(db, `SELECT COUNT(*) AS total ${compiled.from}`).get(...compiled.params)?.total ?? 0;

  let groups: SemanticQueryGroup[] | undefined;
  if (compiled.group) {
    const { group } = compiled;
    const keyed = group.kind === 'multi'
      ? `SELECT CASE WHEN chosen.value IS NULL THEN NULL ELSE chosen.value END AS group_key
          FROM (SELECT ${group.select} AS raw ${compiled.from}) grouped
          LEFT JOIN json_each(grouped.raw) chosen`
      : `SELECT ${group.select} AS group_key ${compiled.from}`;
    groups = readonly<{ group_key: string | number | null; count: number }>(db, `
      SELECT group_key, COUNT(*) AS count FROM (${keyed}) GROUP BY group_key ORDER BY count DESC, group_key
    `).all(...group.params, ...compiled.params).map(row => ({
      key: group.kind === 'checkbox' && row.group_key !== null ? row.group_key === 1 : row.group_key === null ? null : String(row.group_key),
      count: row.count,
    }));
    // 数量相同时按选项顺序（单选、多选），空组最后；不按随机生成的选项 ID 排。
    const property = findWorkspaceDefinition(definitions.properties,query.groupBy ?? '');
    const rank = (key: SemanticQueryGroup['key']) => {
      if (key === null) return Number.MAX_SAFE_INTEGER;
      return property?.options.findIndex(option => option.id === key) ?? -1;
    };
    groups.sort((left, right) => right.count - left.count || rank(left.key) - rank(right.key));
  }

  return {
    rows: readSemanticValueRows(db,'document',rows).map(({row,values}): SemanticQueryRow => {
      const tagIds = JSON.parse(row.tag_ids) as string[];
      return {
        documentId: row.id, name: row.name, nodeType: row.type,
        createdAt: row.created_at, updatedAt: row.updated_at, revision: row.revision,
        tagIds, values: visibleValues(tagIds, values, definitions.tags),
      };
    }),
    total,
    truncated: total > rows.length,
    ...(groups ? { groups } : {}),
  };
}

/**
 * 只取满足条件的文档 ID，不设上限、不排序：给项目概览把字段条件和界面上的其他筛选叠在一起用，
 * 条件含义与 `runSemanticQuery` 同一份编译结果。
 */
export function matchSemanticQuery(
  db: Database.Database,
  query: Omit<SemanticQuery, 'limit' | 'sort' | 'groupBy'>,
  definitions: SemanticQueryDefinitions
): string[] {
  registerSemanticFold(db);
  const compiled = compileSemanticQuery({ ...query, limit: 1 }, definitions);
  return readonly<{ id: string }>(db, `SELECT node.id ${compiled.from}`).all(...compiled.params).map(row => row.id);
}

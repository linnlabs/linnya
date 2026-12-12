import { z } from 'zod';
import { createHash } from 'node:crypto';
import type Database from 'better-sqlite3';
import { invalidRecordQuery, recordSortFields } from '@app/schemas/semantic-field-values';
import type {
  SemanticRecordObjectRef,
  SemanticObjectWindowRequest,
  SemanticObjectWindowResult,
} from '@linnya/plugin-host-contract/backend/semanticRecords';
import {
  orderSql,
  recordSeek,
  type RecordSqlValue,
} from '../../../features/records/functions/recordSeek';
import { registerSemanticFold } from '../../../features/query/orchestration/runSemanticQuery';
import type { SqliteSemanticLayer } from '../createSqliteSemanticLayer';
import { objectFilters } from './recordPredicates';
import { recordFieldVisible, sortKey } from './fieldOrder';

const anchorKeys = z.array(z.union([z.string(), z.number()]));

interface Member extends SemanticRecordObjectRef {
  documentId: string;
  revision: number;
}

/** Host 提供活动文档投影和已启用的容器类型；先定项目归属，再对可见字段筛选、排序。 */
export function readProjectObjectWindow(
  db: Database.Database,
  layer: SqliteSemanticLayer,
  documents: string,
  types: readonly string[],
  project: string,
  request: SemanticObjectWindowRequest
): SemanticObjectWindowResult {
  registerSemanticFold(db);
  return db
    .transaction((): SemanticObjectWindowResult => {
      const { where, fieldIds, start, limit } = request;
      const tags = [...new Set(request.tagIds)].sort();
      if (!tags.length || !Number.isInteger(limit) || limit < 1 || limit > 200)
        return invalidRecordQuery('混合窗口需要标签及 1 到 200 行的页大小');
      const fields = new Map(layer.listProperties().map(field => [field.id, field]));
      const field = (id: string) => fields.get(id) ?? invalidRecordQuery('查询字段已不可用');
      const sort = request.sort?.length
        ? recordSortFields({ kind: 'fields', fields: request.sort }, field)
        : [];
      const filter = objectFilters(where, field, 'm.id', 'm.kind');
      const members = `WITH tagged AS (
      SELECT DISTINCT t.object_kind AS kind,t.object_id AS id FROM json_each(?) wanted
      JOIN semantic_tags tag ON tag.id=wanted.value AND tag.deleted_at IS NULL
      JOIN semantic_object_tags t ON t.tag_id=tag.id WHERE t.object_kind IN ('document','record')
    ), members AS (
      SELECT t.kind,t.id,d.id AS documentId,v.revision FROM tagged t
      LEFT JOIN semantic_records r ON t.kind='record' AND r.id=t.id
      JOIN (${documents}) d ON d.id=CASE t.kind WHEN 'record' THEN r.container_id ELSE t.id END
      JOIN semantic_object_values v ON v.object_kind=t.kind AND v.object_id=t.id
      WHERE d.project_id=? AND d.type<>'folder' AND (t.kind='document' OR
        (r.deleted_at IS NULL AND d.type IN (SELECT value FROM json_each(?))))
    )`;
      const args = [JSON.stringify(tags), project, JSON.stringify(types)];
      // 标签结果跨容器。只读身份和版本即可识别跨项目移动、回收和内容变化，无需给每笔普通写入增加全局水位。
      const digest = createHash('sha256').update(
        JSON.stringify([project, tags, where, sort, fieldIds, layer.readDefinitionRevision()])
      );
      for (const member of db
        .prepare<string[], Member>(`${members} SELECT * FROM members ORDER BY kind,id`)
        .iterate(...args))
        digest.update(JSON.stringify([member.kind, member.id, member.documentId, member.revision]));
      const version = digest.digest('hex');
      if (start && start.cursor.version !== version) return { kind: 'stale_cursor' };
      const cells = sort.map(
        (_, i) =>
          `CASE WHEN ${recordFieldVisible('m.id', 'm.kind')} THEN v.property_values ->> ? END AS cell${i}`
      );
      const keys = sort.map((s, i) => `${sortKey(field(s.fieldId), i)} AS k${i}`);
      const order = [
        ...sort.flatMap((s, i) => [
          { sql: `k${i} IS NULL`, desc: false },
          { sql: `coalesce(k${i},0)`, desc: s.direction === 'desc' },
        ]),
        { sql: 'id', desc: false },
        { sql: 'kind', desc: false },
      ];
      const reverse = start?.kind === 'before';
      if (
        start &&
        (start.cursor.keys.length !== order.length ||
          start.cursor.keys.some(k => typeof k !== 'string' && !Number.isFinite(k)))
      )
        return { kind: 'stale_cursor' };
      const ranges = start
        ? recordSeek(
            order.map(o => ({ ...o, sql: `(${o.sql})` })),
            start.cursor.keys,
            reverse,
            false
          )
        : [{ sql: '1', params: [] }];
      const projection = (parts: readonly string[]) => (parts.length ? ',' + parts.join(',') : '');
      const hits = db
        .prepare<RecordSqlValue[], Member & { anchor: string }>(
          `${members}, cells AS (
      SELECT m.*${projection(cells)} FROM members m
      JOIN semantic_object_values v ON v.object_kind=m.kind AND v.object_id=m.id WHERE ${filter.sql}
    ), sorted AS (SELECT *${projection(keys)} FROM cells)
    SELECT kind,id,documentId,revision,json_array(${order.map(o => o.sql).join(',')}) AS anchor
    FROM sorted WHERE ${ranges.map(r => `(${r.sql})`).join(' OR ')}
    ORDER BY ${orderSql(order, reverse)} LIMIT ?`
        )
        .all(
          ...args,
          ...sort.flatMap(s => [s.fieldId, '$.' + JSON.stringify(s.fieldId)]),
          ...filter.params,
          ...sort.flatMap(s =>
            field(s.fieldId).valueType === 'select'
              ? [JSON.stringify(field(s.fieldId).options)]
              : []
          ),
          ...ranges.flatMap(r => r.params),
          limit + 1
        );
      const more = hits.length > limit;
      const page = hits.slice(0, limit);
      if (reverse) page.reverse();
      const load = (kind: Member['kind']) =>
        layer.listObjectValues(
          kind,
          page.filter(r => r.kind === kind).map(r => r.id)
        );
      const values = { document: load('document'), record: load('record') };
      const cursor = (row: (typeof hits)[number] | undefined) =>
        row ? { version, keys: anchorKeys.parse(JSON.parse(row.anchor)) } : null;
      return {
        kind: 'page',
        first: cursor(page[0]),
        last: cursor(page[page.length - 1]),
        hasPrevious: reverse ? more : !!start,
        hasNext: reverse ? !!start : more,
        rows: page.map(({ kind, id, documentId, revision }) => {
          const data = values[kind].get(id)?.values ?? {};
          return {
            object: { kind, id },
            documentId,
            revision,
            values: Object.fromEntries(
              fieldIds.flatMap(f => (data[f] === undefined ? [] : [[f, data[f]]]))
            ),
          };
        }),
      };
    })
    .deferred();
}

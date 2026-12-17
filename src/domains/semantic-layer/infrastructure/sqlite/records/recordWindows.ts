import type Database from 'better-sqlite3';
import {
  invalidRecordQuery,
  recordQueryIdentity,
  SemanticLayerError,
  validateRecordSearch,
} from '@app/schemas/semantic-field-values';
import type {
  SemanticRecordCursor,
  SemanticRecordPort,
  SemanticRecordWindowVersion,
} from '@linnya/plugin-host-contract/backend/semanticRecords';
import type { RecordContainerAccess } from '../../../features/records/definitions/recordStorage';
import {
  orderSql,
  recordSeek,
  type RecordSqlValue,
} from '../../../features/records/functions/recordSeek';
import { canReadContainer } from './recordPositions';
import { projectRecordRows } from './recordProjection';
import { createRecordRelationGroups } from './relationGroups';
import { createRecordSelection } from './recordSelection';
import { groupExpression, groupTextExpression, recordPredicate } from './recordPredicates';

type Selection = ReturnType<ReturnType<typeof createRecordSelection>['select']>;
interface Hit {
  id: string;
}
function queryResult<T>(run: () => T) {
  try {
    return run();
  } catch (error) {
    if (error instanceof SemanticLayerError && error.code === 'invalid_query')
      return { kind: 'invalid_query' } as const;
    throw error;
  }
}
export function createRecordWindows(
  db: Database.Database,
  projectId: string,
  access: RecordContainerAccess
): Pick<SemanticRecordPort, 'readWindow' | 'count' | 'locate' | 'locateRow' | 'orderRowIds' | 'groups' | 'find'> {
  let relationReader: ReturnType<typeof createRecordRelationGroups> | undefined;
  const relations = () => relationReader ??= createRecordRelationGroups(db,projectId,access);
  const selection = () => createRecordSelection(db,relations);
  const clock = db.prepare<[string], SemanticRecordWindowVersion>(`SELECT
    coalesce(c.data_revision, 0) AS dataRevision, coalesce(c.order_revision, 0) AS orderRevision,
    coalesce((SELECT revision FROM semantic_record_definition_clock WHERE id=1), 0) AS definitionRevision
    FROM (SELECT ? AS id) scope LEFT JOIN semantic_record_containers c ON c.id=scope.id`);
  function version(id: string) {
    if (!canReadContainer(access, projectId, id)) invalidRecordQuery('容器不可用');
    const row = clock.get(id);
    if (!row) throw new Error('无法读取记录窗口水位');
    return row;
  }
  function cursor(
    queryKey: string,
    mark: SemanticRecordWindowVersion,
    hit?: Hit
  ): SemanticRecordCursor | null {
    return hit
      ? { queryKey, version: mark, key: hit.id }
      : null;
  }
  function scan(
    s: Selection,
    limit: number,
    reverse: boolean,
    anchor?: RecordSqlValue[],
    include = false
  ) {
    const hits: Hit[] = [];
    const ranges = anchor
      ? recordSeek(s.order, anchor, reverse, include)
      : [{ sql: '1', params: [] }];
    for (const range of ranges) {
      const slice = db
        .prepare<
          unknown[],
          Hit
        >(`SELECT r.id ${s.from} AND ${range.sql} ORDER BY ${orderSql(s.order, reverse)} LIMIT ?`)
        .all(...s.params, ...range.params, limit - hits.length);
      for (const hit of slice) hits.push(hit);
      if (hits.length === limit) break;
    }
    return hits;
  }
  return {
    count: query =>
      db
        .transaction(() => {
          if (!canReadContainer(access, projectId, query.containerId))
            return {
              total: 0,
              version: { dataRevision: 0, definitionRevision: 0, orderRevision: 0 },
            };
          const s = selection().select(query);
          const row = db
            .prepare<unknown[], { total: number }>(`SELECT count(*) AS total ${s.from}`)
            .get(...s.params);
          if (!row) throw new Error('无法读取记录数');
          return { total: row.total, version: version(query.containerId) };
        })
        .deferred(),
    locate: (query, index) =>
      queryResult(() =>
        db
          .transaction(() => {
            if (!Number.isSafeInteger(index) || index < 0) invalidRecordQuery('无效的行序号');
            const mark = version(query.containerId);
            const s = selection().select(query, query.sort, mark);
            const hit = db
              .prepare<
                unknown[],
                Hit
              >(`SELECT r.id ${s.from} ORDER BY ${orderSql(s.order)} LIMIT 1 OFFSET ?`)
              .get(...s.params, index);
            return { kind: 'located', cursor: cursor(recordQueryIdentity(projectId,query,s.membership), mark, hit), version: mark } as const;
          })
          .deferred()
      ),
    orderRowIds: (query, ids) => db.transaction(() => {
      const mark = version(query.containerId);
      const s = selection().select(query, query.sort, mark);
      return db.prepare<unknown[], Hit>(`SELECT r.id ${s.from}
        AND r.id IN (SELECT value FROM json_each(?)) ORDER BY ${orderSql(s.order)}`)
        .all(...s.params, JSON.stringify(ids)).map(row => row.id);
    }).deferred(),
    locateRow: (query, id, rank) =>
      queryResult(() => db.transaction(() => {
        const mark = version(query.containerId);
        const s = selection().select(query, query.sort, mark);
        const key = recordQueryIdentity(projectId, query, s.membership);
        const anchor = db.prepare<unknown[], RecordSqlValue[]>(
          `SELECT ${s.order.map(c => c.sql).join(',')} ${s.from} AND r.id=?`
        ).raw().get(...s.params, id);
        let index: number | undefined;
        if (anchor && rank) {
          index = 0;
          for (const range of recordSeek(s.order, anchor, true, false)) {
            const result = db.prepare<unknown[], { total: number }>(
              `SELECT count(*) AS total ${s.from} AND ${range.sql}`
            ).get(...s.params, ...range.params);
            index += result?.total ?? 0;
          }
        }
        return { kind: 'located', cursor: cursor(key, mark, anchor ? { id } : undefined), version: mark, index } as const;
      }).deferred()),
    readWindow: ({ query, limit, start, fieldIds }) =>
      queryResult(() =>
        db
          .transaction(() => {
            if (!Number.isSafeInteger(limit) || limit < 1) invalidRecordQuery('无效的窗口大小');
            const mark = version(query.containerId);
            const s = selection().select(query, query.sort, mark);
            const queryKey = recordQueryIdentity(projectId,query,s.membership);
            let anchor: RecordSqlValue[] | undefined;
            if (start && start.kind !== 'last') {
              const prior = start.cursor.version;
              if (
                start.cursor.queryKey !== queryKey ||
                prior.dataRevision !== mark.dataRevision ||
                prior.definitionRevision !== mark.definitionRevision ||
                prior.orderRevision !== mark.orderRevision
              )
                return { kind: 'repaginate' } as const;
              // 由同一快照内实际命中的行读取排序键，调用方不能伪造排序值或传入别组的锚点。
              anchor = db
                .prepare<unknown[], RecordSqlValue[]>(
                  `SELECT ${s.order.map(c => c.sql).join(',')} ${s.from} AND r.id=?`
                )
                .raw()
                .get(...s.params, start.cursor.key);
              if (!anchor) return { kind: 'repaginate' } as const;
            }
            const reverse = start?.kind === 'last' || start?.kind === 'before';
            const include = start?.kind === 'at';
            const hits = scan(s, limit + 1, reverse, anchor, include);
            const more = hits.length > limit;
            if (more) hits.pop();
            if (reverse) hits.reverse();
            const preceding =
              anchor !== undefined && (!include || scan(s, 1, true, anchor).length > 0);
            return {
              kind: 'page',
              version: mark,
              rows: projectRecordRows(
                db,
                query.containerId,
                hits.map(h => h.id),
                fieldIds
              ),
              first: cursor(queryKey, mark, hits[0]),
              last: cursor(queryKey, mark, hits[hits.length - 1]),
              hasPrevious: reverse ? more : preceding,
              hasNext: reverse ? preceding : more,
            } as const;
          })
          .deferred()
      ),
    groups: (query, id, displayField) =>
      db
        .transaction(() => {
          const mark = version(query.containerId);
          const { select, field } = selection();
          const s = select(query);
          const type = field(id).valueType;
          if (type === 'object_refs') return {version:mark,groups:relations().groups(s,id,displayField)};
          const raw = groupExpression(field, 'r.id', id);
          const multi = type === 'multi_select';
          const text = type === 'text' || type === 'url';
          const label = text ? groupTextExpression('r.id', id) : { sql: 'NULL', params: [] };
          const source = `(SELECT ${raw.sql} AS cell,${label.sql} AS label ${s.from}) cells`;
          const rows = db
            .prepare<unknown[], { key: string | number | null; count: number; label: string | null }>(
              `SELECT ${multi ? 'choice.value' : 'cell'} AS key,count(*) AS count,min(cells.label) AS label
        FROM ${source} ${multi ? 'LEFT JOIN json_each(cells.cell) choice' : ''} GROUP BY 1 ORDER BY count DESC,key IS NULL,key`
            )
            .all(...raw.params, ...label.params, ...s.params);
          return {
            version: mark,
            groups: rows.map(({ key, count, label }) => ({
              key: type === 'checkbox' && key !== null ? Boolean(key) : key,
              count,
              // 只差大小写的几种写法归在一组，取其中排序最前的一种，同一份数据每次显示都一样。
              ...(text && key !== null ? { label } : {}),
            })),
          };
        })
        .deferred(),
    find: (query, search) =>
      db
        .transaction(() => {
          const mark = version(query.containerId);
          const { select, field } = selection();
          validateRecordSearch(search, field);
          const s = select(query, query.sort, mark);
          // 从显示序号向后顺读，仅交付命中标志；找到一页即停止 SQLite 迭代。
          const matches = [...new Set(search.fieldIds)].map(fieldId =>
            recordPredicate(field, 'r.id', { kind: 'contains', value: search.text, fieldId })
          );
          const candidates = db
            .prepare<unknown[], { hit: number }>(
              `SELECT (${matches.map(p => p.sql).join(' OR ')}) AS hit ${s.from}
            ORDER BY ${orderSql(s.order)} LIMIT -1 OFFSET ?`
            )
            .iterate(...matches.flatMap(p => p.params), ...s.params, search.fromIndex);
          const indices: number[] = [];
          let ordinal = search.fromIndex;
          for (const row of candidates) {
            if (row.hit) indices.push(ordinal);
            if (indices.length === search.limit) break;
            ordinal++;
          }
          return { version: mark, indices };
        })
        .deferred(),
  };
}

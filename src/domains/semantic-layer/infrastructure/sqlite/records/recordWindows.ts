import type Database from 'better-sqlite3';
import type {
  SemanticRecordCursor, SemanticRecordPort, SemanticRecordQuery, SemanticRecordWindowVersion,
} from '@linnya/plugin-host-contract/backend/semanticRecords';
import type { RecordContainerAccess } from '../../../features/records/definitions/recordStorage';
import { decodeRecordAnchor, recordQueryKey, sameRecordVersion, type RecordAnchor } from '../../../features/records/functions/recordCursor';
import { recordSeek } from '../../../features/records/functions/recordSeek';
import { SemanticLayerError } from '../../../definitions/semanticLayer';
import { canReadContainer } from './recordPositions';
import { projectRecordRows } from './recordProjection';
import { createRecordSelection, type RecordSegment } from './recordSelection';

interface Hit { id: string; sortKey: string | number | null }

export function createRecordWindows(db: Database.Database, projectId: string, access: RecordContainerAccess):
Pick<SemanticRecordPort, 'readWindow' | 'count' | 'locate'> {
  const selection = createRecordSelection(db);
  const clock = db.prepare<[string], SemanticRecordWindowVersion>(`SELECT
    coalesce(c.data_revision, 0) AS dataRevision, coalesce(c.order_revision, 0) AS orderRevision,
    coalesce((SELECT revision FROM semantic_record_definition_clock WHERE id=1), 0) AS definitionRevision
    FROM (SELECT ? AS id) scope LEFT JOIN semantic_record_containers c ON c.id=scope.id`);
  function version(id: string) {
    const row = clock.get(id);
    if (!row) throw new Error('无法读取记录窗口水位');
    return row;
  }
  function count(segment: RecordSegment) {
    const row = db.prepare<unknown[], { total: number }>(`SELECT count(*) AS total FROM ${segment.from}
      WHERE ${segment.terms.join(' AND ')}`).get(...segment.params);
    if (!row) throw new Error('无法读取记录数');
    return row.total;
  }
  function scan(segment: RecordSegment, limit: number, reverse: boolean, offset: number, anchor?: RecordAnchor, include = false) {
    const seek = anchor && recordSeek(segment.key, segment.id, segment.desc, reverse, anchor, include);
    const terms = seek ? [...segment.terms, seek.sql] : segment.terms;
    const order = [
      ...(segment.empty ? [] : [`${segment.key} ${segment.desc !== reverse ? 'DESC' : 'ASC'}`]), `${segment.id} ${reverse ? 'DESC' : 'ASC'}`,
    ];
    return db.prepare<unknown[], Hit>(`SELECT ${segment.id} AS id, ${segment.key} AS sortKey FROM ${segment.from}
      WHERE ${terms.join(' AND ')} ORDER BY ${order.join(', ')} LIMIT ? OFFSET ?`)
      .all(...segment.params, ...(seek?.params ?? []), limit, offset);
  }
  function cursor(query: SemanticRecordQuery, version: SemanticRecordWindowVersion, hit?: Hit): SemanticRecordCursor | null {
    return hit ? { queryKey: recordQueryKey(projectId, query), version, key: JSON.stringify([hit.sortKey === null, hit.sortKey, hit.id]) } : null;
  }
  return {
    count: db.transaction((query: Omit<SemanticRecordQuery, 'sort'>) => {
      if (!canReadContainer(access, projectId, query.containerId)) return { total: 0, version: { dataRevision: 0, orderRevision: 0, definitionRevision: 0 } };
      const segment = selection.manual(query);
      if (!segment) throw new SemanticLayerError('invalid_query', '记录计数条件无效');
      return { total: count(segment), version: version(query.containerId) };
    }).deferred,
    locate: (query, index) => db.transaction(() => {
      if (!Number.isSafeInteger(index) || index < 0 || !canReadContainer(access, projectId, query.containerId)) return { kind: 'invalid_query' } as const;
      const mark = version(query.containerId);
      const segments = selection.segments(query, mark);
      if (!segments) return { kind: 'invalid_query' } as const;
      let remaining = index;
      for (const segment of segments) {
        const hit = scan(segment, 1, false, remaining)[0];
        if (hit) return { kind: 'located', cursor: cursor(query, mark, hit), version: mark } as const;
        if (segment !== segments[segments.length - 1]) remaining -= count(segment);
      }
      return { kind: 'located', cursor: null, version: mark } as const;
    }).deferred(),
    readWindow: ({ query, limit, start, fieldIds }) => db.transaction(() => {
      if (!Number.isSafeInteger(limit) || limit < 1 || !canReadContainer(access, projectId, query.containerId)) return { kind: 'invalid_query' } as const;
      const mark = version(query.containerId);
      const segments = selection.segments(query, mark);
      if (!segments) return { kind: 'invalid_query' } as const;
      const reverse = start?.kind === 'last' || start?.kind === 'before';
      let anchor: RecordAnchor | undefined;
      if (start && start.kind !== 'last') {
        if (start.cursor.queryKey !== recordQueryKey(projectId, query) || !sameRecordVersion(start.cursor.version, mark)) return { kind: 'repaginate' } as const;
        const key = decodeRecordAnchor(start.cursor.key);
        if (!key) return { kind: 'repaginate' } as const;
        anchor = key;
      }
      if (reverse) segments.reverse();
      const first = anchor ? segments.findIndex(s => s.empty === (anchor[0] === null)) : 0;
      if (first < 0) return { kind: 'repaginate' } as const;
      if (anchor) {
        // 游标不可信；必须仍然指向这一查询里的同一排序键，不能用编造的锚点跳过记录。
        const s = segments[first];
        const found = db.prepare(`SELECT 1 FROM ${s.from} WHERE ${s.terms.join(' AND ')} AND ${s.id} = ? AND ${s.key} IS ?`)
          .get(...s.params, anchor[1], anchor[0]);
        if (!found) return { kind: 'repaginate' } as const;
      }
      const hits: Hit[] = [];
      for (const segment of segments.slice(first)) {
        const slice = scan(segment, limit + 1 - hits.length, reverse, 0, segment === segments[first] ? anchor : undefined, start?.kind === 'at');
        for (const hit of slice) hits.push(hit);
        if (hits.length > limit) break;
      }
      const more = hits.length > limit;
      if (more) hits.pop();
      if (reverse) hits.reverse();
      let preceding = !!anchor;
      if (anchor && start?.kind === 'at') {
        preceding = scan(segments[first], 1, true, 0, anchor).length > 0 || segments.slice(0, first).some(s => scan(s, 1, true, 0).length > 0);
      }
      return { kind: 'page', version: mark, rows: projectRecordRows(db, query.containerId, hits.map(hit => hit.id), fieldIds),
        first: cursor(query, mark, hits[0]), last: cursor(query, mark, hits[hits.length - 1]),
        hasPrevious: reverse ? more : preceding, hasNext: reverse ? preceding : more } as const;
    }).deferred(),
  };
}

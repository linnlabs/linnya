import { JsonValueSchema } from '@app/schemas';
import type {
  SemanticRecord,
  SemanticRecordQuery,
  SemanticRecordPort,
  SemanticRecordPage,
} from '@plugin/backend/semanticRecords';
import { z } from 'zod';
import type { BaseRowWindowSource, BaseRowQuery } from '../../../shared/definitions/rowWindow';
import { windowRequestSchema } from '../../../shared/features/rowWindow/messages';
import type { BaseRecordAccess } from '../../adapters/baseHost';
import { columnContext, requireColumn } from '../baseDocument/columns';
import type { BaseLayout } from '../baseDocument/layout';
import { baseColumnTypes } from '../columnTypes';
import { compileRecordQuery } from '../recordQuery';
import type { RowEvents } from './events';

const natural = z.int().nonnegative();
const cursorSchema = z.strictObject({
  scope: z.string(),
  index: natural,
  cursor: z.strictObject({
    queryKey: z.string(),
    key: z.string(),
    version: z.strictObject({
      dataRevision: natural,
      definitionRevision: natural,
      orderRevision: natural,
    }),
  }),
});
export function projectRow(row: SemanticRecord, columnIds: readonly string[]) {
  return {
    rowId: row.id,
    version: row.revision,
    cells: Object.fromEntries(
      columnIds.map(id => [
        id,
        JsonValueSchema.parse(
          Object.prototype.hasOwnProperty.call(row.values, id) ? row.values[id] : null
        ),
      ])
    ),
  };
}
function readAt(
  records: SemanticRecordPort,
  query: SemanticRecordQuery,
  start: number,
  limit: number,
  fieldIds: readonly string[]
) {
  const location = records.locate(query, start);
  if (location.kind !== 'located') throw new Error('无法定位请求的行号。');
  if (!location.cursor) return null;
  return records.readWindow({
    query,
    fieldIds,
    limit,
    start: { kind: 'at', cursor: location.cursor },
  });
}
export function createRecordWindowSource(
  projectId: string,
  access: BaseRecordAccess,
  layoutFor: (id: string) => BaseLayout,
  events: RowEvents
): BaseRowWindowSource {
  const { records } = access;
  function queryFor(input: BaseRowQuery) {
    const layout = layoutFor(input.containerId);
    return {
      layout,
      query: compileRecordQuery(layout, input.containerId, input.sorts, input.filter),
    };
  }
  return {
    async readWindow(input) {
      const request = windowRequestSchema.parse(input);
      const { query, layout } = queryFor(request);
      for (const id of request.columnIds) requireColumn(layout, id);
      const { window, columnIds } = request;
      // 记录游标是宿主的不透明值；附带原查询和下一行号，以便水位过期后重取同一窗口。
      const scope = JSON.stringify([projectId, query]);
      let start: number, page: ReturnType<typeof readAt>;
      if (window.kind === 'cursor') {
        const token = cursorSchema.parse(JSON.parse(window.after));
        if (token.scope !== scope) throw new Error('游标不属于当前查询。');
        start = token.index;
        page = records.readWindow({
          query,
          fieldIds: columnIds,
          limit: window.limit,
          start: { kind: 'after', cursor: token.cursor },
        });
      } else {
        start = window.start;
        page = readAt(records, query, start, window.limit, columnIds);
      }
      if (page?.kind === 'repaginate')
        page = readAt(records, query, start, window.limit, columnIds);
      if (page === null)
        return { start: Math.min(start, records.count(query).total), rows: [], nextCursor: null };
      if (page.kind !== 'page') throw new Error('记录查询已变化，请重新读取窗口。');
      return {
        start,
        rows: page.rows.map(row => projectRow(row, columnIds)),
        nextCursor:
          page.hasNext && page.last
            ? JSON.stringify({ scope, index: start + page.rows.length, cursor: page.last })
            : null,
      };
    },
    async count(input) {
      return records.count(queryFor(input).query).total;
    },
    async locate(input, id) {
      const { query } = queryFor(input),
        target = records.read(id);
      if (!target || target.inTrash || target.containerId !== input.containerId) return null;
      // 端口只有行号到游标的定位；反查名次只分页取身份，不展开单元格。
      let start = 0,
        after: SemanticRecordPage['last'] = null;
      do {
        const page = records.readWindow({
          query,
          limit: 256,
          fieldIds: [],
          start: after ? { kind: 'after', cursor: after } : undefined,
        });
        if (page.kind !== 'page') throw new Error('定位期间查询已变化，请重试。');
        const i = page.rows.findIndex(r => r.id === id);
        if (i !== -1) return start + i;
        start += page.rows.length;
        after = page.hasNext ? page.last : null;
      } while (after);
      return null;
    },
    subscribe(id, listener) {
      layoutFor(id);
      return events.subscribe(id, listener);
    },
    async writeCell(request) {
      const { containerId, rowId, columnId, value, expectedVersion } = request;
      const layout = layoutFor(containerId);
      const row = records.read(rowId),
        col = layout.columns.find(c => c.columnId === columnId);
      if (!col || !row || row.inTrash || row.containerId !== containerId)
        return { ok: false, code: 'not_found', message: '目标单元格已不在。' };
      const parsed = baseColumnTypes[col.type].parse(value, columnContext(access, col));
      if (!parsed.ok) return { ok: false, code: 'invalid_value', message: parsed.message };
      const result = records.write({
        kind: 'set',
        id: rowId,
        expectedRevision: expectedVersion,
        cells: { [columnId]: { value: parsed.value } },
      });
      if (result.kind === 'written') {
        const version = result.receipt.revision;
        if (version !== expectedVersion) events.publish({ containerId, rowId, version });
        return { ok: true, result: { rowId, columnId, version } };
      }
      if (result.kind === 'revision_conflict')
        return {
          ok: false,
          code: 'version_conflict',
          message: `行版本已变为 ${result.currentRevision}。`,
        };
      if (
        result.kind === 'record_unavailable' ||
        result.kind === 'container_unavailable' ||
        result.kind === 'target_unavailable'
      )
        return { ok: false, code: 'not_found', message: '行、容器或引用目标已不在。' };
      return { ok: false, code: 'invalid_value', message: result.kind };
    },
  };
}

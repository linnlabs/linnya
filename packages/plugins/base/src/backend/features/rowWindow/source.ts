import { uniqueMessage, uniqueOccupant } from '../recordWrites/uniqueConflicts';
import { viewStatistics } from '../recordQuery/statistics';
import { dateStorageOf, isFindableColumn } from '../../../shared/definitions/columnTypes';
import { calendarGroups, calendarCondition, withinDateGroup } from '../recordQuery/dateGroups';
import { orderGroups } from '../recordQuery/groupOrder';
import { firstDueTime } from '../../../shared/features/rowWindow/filter';
import { readAt } from './readAt';
import { createWorkspaceWriteTransaction } from '@plugin/backend/workspaceWriteTransaction';
import { endClaimByStatusEdit, statusEditProblem } from '../tasks/statusEdit';
import { gridTaskProjection } from '../tasks/gridProjection';
import { recordTitle, relationTitles, titleField } from './relationTitles';
import { canGroup } from '../recordQuery/viewConditions';
import type { PluginSqliteDatabasePort } from '@plugin/backend/toolRuntime';
import { projectRow } from './presentation';
import { readBaseBacklinks } from './backlinks';
import { readRowHistory } from './history';
import { z } from 'zod';
import type {
  BaseCellWriteReceipt,
  BaseRowWindowSource,
  BaseRowQuery,
  BaseVisibleRowGroups,
  BaseRowWindowRequest,
  BaseWindowRow,
} from '../../../shared/definitions/rowWindow';
import { windowRequestSchema } from '../../../shared/features/rowWindow/messages';
import type { BaseRecordAccess } from '../../adapters/baseHost';
import { columnContext, requireColumn } from '../baseDocument/columns';
import type { BaseLayout } from '../baseDocument/layout';
import { baseColumnTypes } from '../columnTypes';
import { compileRecordQuery } from '../recordQuery';
import { subscribeTable } from './events';
import { findSourceLockedColumns, sourceColumnLockFailure } from '../ingest/locks';
import { resolveExpectedRevision } from '../gridOperations/resolveExpectedRevision';

const natural = z.int().nonnegative();
const cursorSchema = z.strictObject({
  scope: z.string(),
  asOf: z.int().optional(),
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
export function readCursorTime(after: string) {
  return cursorSchema.parse(JSON.parse(after)).asOf;
}
export function createRecordWindowSource(
  db: PluginSqliteDatabasePort,
  projectId: string,
  access: BaseRecordAccess,
  layoutFor: (id: string) => BaseLayout,
  projectTasks = false,
  event?: unknown
): BaseRowWindowSource &
  Required<
    Pick<BaseRowWindowSource, 'statistics' | 'readBacklinks' | 'readHistory' | 'groups' | 'find' | 'subscribeTable'>
  > & {
    orderRows(input: BaseRowQuery, rowIds: readonly string[], groups?: BaseVisibleRowGroups): string[];
    delta(
      input: BaseRowWindowRequest,
      known: readonly Pick<BaseWindowRow, 'rowId' | 'version'>[]
    ): { start: number; nextCursor: string | null; rowIds: string[]; updates: BaseWindowRow[] };
  } {
  const { records } = access;
  function queryFor(input: BaseRowQuery) {
    const layout = layoutFor(input.containerId);
    const query = compileRecordQuery(
      layout,
      input.containerId,
      input.sorts,
      input.filter,
      input.asOf
    );
    return { layout, query: groupQuery(input, layout, query, input.group) };
  }
  function groupQuery(
    input: BaseRowQuery,
    layout: BaseLayout,
    query: ReturnType<typeof compileRecordQuery>,
    group: BaseRowQuery['group']
  ): ReturnType<typeof compileRecordQuery> {
    if (!group) return query;
    const { columnId, key } = group;
    const column = requireColumn(layout, columnId);
    if (!canGroup(column)) throw new Error(`${column.label ?? '此列'}不支持分组。`);
    if (input.groupDateUnit && key !== null) {
      const dateType = dateStorageOf(column.type);
      if (!dateType)
        throw new Error('日期粒度仅用于日期或时刻列。');
      return {
        ...query,
        where: withinDateGroup(
          query.where,
          calendarCondition(columnId, dateType, key, input.groupDateUnit)
        ),
      };
    }
    return { ...query, group: { fieldId: columnId, key } };
  }
  // 值、行版本和逐格来源须对应同一 SQLite 快照。
  function readPage(input: BaseRowWindowRequest, identitiesOnly = false) {
    const request = windowRequestSchema.parse(input);
    const window =
      request.window.kind === 'cursor'
        ? {
            token: cursorSchema.parse(JSON.parse(request.window.after)),
            limit: request.window.limit,
          }
        : request.window;
    const asOf =
      ('token' in window ? window.token.asOf : undefined) ??
      request.asOf ??
      firstDueTime(request.filter) ??
      Date.now();
    const { query, layout } = queryFor({ ...request, asOf });
    const columns = request.columnIds.map(id => requireColumn(layout, id));
    const tasks = projectTasks
      ? gridTaskProjection(db, projectId, records, input.containerId, layout)
      : undefined;
    const columnIds = identitiesOnly
      ? []
      : tasks
        ? [...new Set([...request.columnIds, ...tasks.fieldIds])]
        : request.columnIds;
    // 记录游标是宿主的不透明值；附带原查询和下一行号，以便水位过期后重取同一窗口。
    const scope = JSON.stringify([projectId, query]);
    let start: number, page: ReturnType<typeof readAt>;
    if ('token' in window) {
      const { token } = window;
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
    if (page?.kind === 'repaginate') page = readAt(records, query, start, window.limit, columnIds);
    if (page === null)
      return {
        start: Math.min(start, records.count(query).total),
        rows: [],
        nextCursor: null,
        columns,
        tasks,
      };
    if (page.kind !== 'page') throw new Error('记录查询已变化，请重新读取窗口。');
    return {
      start,
      rows: page.rows,
      columns,
      tasks,
      nextCursor:
        page.hasNext && page.last
          ? JSON.stringify({
              scope,
              asOf,
              index: start + page.rows.length,
              cursor: page.last,
            })
          : null,
    };
  }
  return {
    async statistics(input, columnIds) {
      const { query, layout } = queryFor(input);
      const columns = columnIds?.map(id => requireColumn(layout, id)) ?? layout.columns;
      return viewStatistics(records, query, columns);
    },
    async groups(input, columnId) {
      if (input.group) throw new Error('仅支持一层分组，请从完整视图中读取分组列表。');
      const { layout, query } = queryFor(input);
      const column = requireColumn(layout, columnId);
      if (!canGroup(column)) throw new Error(`${column.label ?? '此列'}不支持分组。`);
      const result = records.groups(
        { containerId: query.containerId, where: query.where },
        columnId
      );
      const dateType = dateStorageOf(column.type);
      const groups =
        input.groupDateUnit && dateType
          ? calendarGroups(result.groups, dateType, input.groupDateUnit)
          : result.groups;
      const options = columnContext(access, column).options;
      return { ...result, groups: orderGroups(groups, column, options, input.groupOrder) };
    },
    async find(input, { columnIds, text, fromIndex, limit }) {
      const { layout, query } = queryFor(input);
      for (const id of columnIds) {
        if (!isFindableColumn(requireColumn(layout, id).type))
          throw new Error('仅支持在文字和网址列中查找。');
      }
      return records.find(query, { fieldIds: columnIds, text, fromIndex, limit });
    },
    async readBacklinks(containerId, rowId) {
      layoutFor(containerId);
      return readBaseBacklinks(db, projectId, access, layoutFor, containerId, rowId);
    },
    async readHistory(containerId, rowId) {
      return readRowHistory(db, projectId, access, layoutFor(containerId), containerId, rowId);
    },
    async readWindow(input) {
      return db
        .transaction(() => {
          const { start, nextCursor, rows, columns, tasks } = readPage(input);
          const title = relationTitles(db, records);
          const sources = records.readCellSources(input.containerId, rows.map(r => r.id), columns.map(c => c.columnId));
          return {
            start,
            nextCursor,
            rows: rows.map(row => ({
              ...projectRow(row, columns, access, title, sources),
              ...(tasks ? { task: tasks.row(row) } : {}),
            })),
          };
        })
        .deferred();
    },
    delta(input, known) {
      return db
        .transaction(() => {
          const { start, nextCursor, rows, columns, tasks } = readPage(input, true);
          const reusable = new Map(known.map(row => [row.rowId, row.version]));
          // 行身份顺序必须重新查询。筛选、排序可能让其他行进入本窗，只有缺少投影的行才展开格子。
          const title = relationTitles(db, records);
          const changed = rows.filter(row => reusable.get(row.id) !== row.revision);
          const sources = records.readCellSources(input.containerId, changed.map(r => r.id), columns.map(c => c.columnId));
          const fields = [...new Set([...columns.map(c => c.columnId), ...(tasks?.fieldIds ?? [])])];
          const updates = records.readRows(input.containerId, changed.map(r => r.id), fields)
            .map(row => ({
              ...projectRow(row, columns, access, title, sources),
              ...(tasks ? { task: tasks.row(row) } : {}),
            }));
          return { start, nextCursor, rowIds: rows.map(row => row.id), updates };
        })
        .deferred();
    },
    async count(input) {
      return records.count(queryFor(input).query).total;
    },
    async locate(input, id) {
      const { query } = queryFor(input);
      const location = records.locateRow(query, id, true);
      return location.kind === 'located' ? location.index ?? null : null;
    },
    orderRows(input, rowIds, groups) {
      return db
        .transaction(() => {
          const { query, layout } = queryFor(input);
          const pending = new Set(rowIds);
          const ordered: string[] = [];
          const sections = groups
            ? groups.keys.map(key => ({ columnId: groups.columnId, key }))
            : [undefined];
          // 多选记录可出现在多个组中，只取第一个可见位置。
          for (const group of sections) {
            if (!pending.size) break;
            for (const id of records.orderRowIds(groupQuery(input, layout, query, group), [...pending])) {
              pending.delete(id);
              ordered.push(id);
            }
          }
          return ordered;
        })
        .deferred();
    },
    subscribeTable(id, listener) {
      layoutFor(id);
      return subscribeTable(records, id, listener);
    },
    subscribe(id, listener) {
      layoutFor(id);
      return subscribeTable(records, id, event => event.rows?.forEach(listener));
    },
    async writeCell(request, claimEnd) {
      const { containerId, rowId, columnId, value, expectedVersion, expectedValue } = request;
      return createWorkspaceWriteTransaction(db, (): BaseCellWriteReceipt => {
        const layout = layoutFor(containerId);
        const row = records.read(rowId),
          col = layout.columns.find(c => c.columnId === columnId);
        if (!col || !row || row.inTrash || row.containerId !== containerId)
          return { ok: false as const, code: 'not_found', message: '目标单元格已不存在。' };
        const lock = findSourceLockedColumns(db, containerId).get(columnId);
        if (lock) {
          const failure = sourceColumnLockFailure(col, lock);
          return { ok: false as const, code: 'source_column_locked' as const, message: failure.message };
        }
        const parsed = baseColumnTypes[col.type].parse(value, columnContext(access, col));
        if (!parsed.ok) return { ok: false as const, code: 'invalid_value', message: parsed.message };
        const problem =
          projectTasks && statusEditProblem(layout, row, { [columnId]: parsed.value });
        const cells = { [columnId]: { value: parsed.value } };
        const result = problem
          ? endClaimByStatusEdit(
              db,
              records,
              event,
              {
                containerId,
                rowId,
                // 授权绑定用户确认时看到的行版本，这一行之后有任何改动都要重新确认。
                expectedRevision: expectedVersion,
                cells,
                title: recordTitle(row, titleField(layout.columns)),
                label: col.options?.find(option => option.id === parsed.value)?.name,
              },
              claimEnd
            )
          : records.write({
              kind: 'set',
              id: rowId,
              expectedRevision: resolveExpectedRevision(records, rowId, expectedVersion, [
                { columnId, expectedValue },
              ]),
              cells,
            });
        if (result.kind === 'written') {
          const version = result.receipt.revision;
          return { ok: true as const, result: { rowId, columnId, version } };
        }
        if (result.kind === 'unique_conflict')
          return {
            ok: false as const,
            code: result.kind,
            message: uniqueMessage(records, layout, result.fieldId, result.conflictId),
            conflict: uniqueOccupant(records, layout, result.conflictId),
          };
        if (result.kind === 'revision_conflict')
          return {
            ok: false as const,
            code: 'version_conflict',
            message: '此记录已更改，请刷新后重试。',
          };
        if (
          result.kind === 'record_unavailable' ||
          result.kind === 'container_unavailable' ||
          result.kind === 'target_unavailable'
        )
          return { ok: false as const, code: 'not_found', message: '记录、所在的表或关联目标已不可用。' };
        return { ok: false as const, code: 'invalid_value', message: result.kind };
      })();
    },
  };
}

import { viewStatistics } from '../recordQuery/statistics';
import { calendarGroups, calendarCondition, withinDateGroup } from '../recordQuery/dateGroups';
import { firstDueTime } from '../../../shared/features/rowWindow/filter';
import { readAt } from './readAt';
import { createWorkspaceWriteTransaction } from '@plugin/backend/workspaceWriteTransaction';
import { saveReview } from '../tasks/reviews';
import { statusEditProblem } from '../tasks/statusEdit';
import { gridTaskProjection } from '../tasks/gridProjection';
import { relationTitles } from './relationTitles';
import { canGroup } from '../recordQuery/viewConditions';
import type { PluginSqliteDatabasePort } from '@plugin/backend/toolRuntime';
import { projectRow, readBaseBacklinks } from './presentation';
import type { SemanticRecordPage } from '@plugin/backend/semanticRecords';
import { z } from 'zod';
import type {
  BaseRowWindowSource,
  BaseRowQuery,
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
    Pick<BaseRowWindowSource, 'statistics' | 'readBacklinks' | 'groups' | 'find' | 'subscribeTable'>
  > & {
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
    if (!input.group) return { layout, query };
    const { columnId, key } = input.group;
    const column = requireColumn(layout, columnId);
    if (!canGroup(column)) throw new Error(`${column.label ?? '此列'}不支持分组。`);
    if (input.groupDateUnit && key !== null) {
      if (column.type !== 'date' && column.type !== 'datetime')
        throw new Error('日期粒度仅用于日期或时刻列。');
      return {
        layout,
        query: {
          ...query,
          where: withinDateGroup(
            query.where,
            calendarCondition(columnId, column.type, key, input.groupDateUnit)
          ),
        },
      };
    }
    return { layout, query: { ...query, group: { fieldId: columnId, key } } };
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
    async statistics(input) {
      return db
        .transaction(() => {
          const { query, layout } = queryFor(input);
          return viewStatistics(records, query, layout.columns);
        })
        .deferred();
    },
    async groups(input, columnId) {
      if (input.group) throw new Error('只支持一层分组，请从整个视图读取组列表。');
      const { layout, query } = queryFor(input);
      const column = requireColumn(layout, columnId);
      if (!canGroup(column)) throw new Error(`${column.label ?? '此列'}不支持分组。`);
      const result = records.groups(
        { containerId: query.containerId, where: query.where },
        columnId
      );
      if (input.groupDateUnit && (column.type === 'date' || column.type === 'datetime'))
        return {
          ...result,
          groups: calendarGroups(result.groups, column.type, input.groupDateUnit),
        };
      if (column.type !== 'select' && column.type !== 'status') return result;
      const options = columnContext(access, column).options;
      const ranks = new Map(options.map((option, index) => [option.id, index]));
      const rank = ({ key }: (typeof result.groups)[number]) =>
        key === null
          ? options.length + 1
          : typeof key === 'string'
            ? (ranks.get(key) ?? options.length)
            : options.length;
      return { ...result, groups: [...result.groups].sort((a, b) => rank(a) - rank(b)) };
    },
    async find(input, { columnIds, text, fromIndex, limit }) {
      const { layout, query } = queryFor(input);
      for (const id of columnIds) {
        if (!['text', 'url'].includes(requireColumn(layout, id).type))
          throw new Error('查找只支持文本和网址列。');
      }
      return records.find(query, { fieldIds: columnIds, text, fromIndex, limit });
    },
    async readBacklinks(containerId, rowId) {
      layoutFor(containerId);
      return readBaseBacklinks(db, projectId, records, layoutFor, containerId, rowId);
    },
    async readWindow(input) {
      return db
        .transaction(() => {
          const { start, nextCursor, rows, columns, tasks } = readPage(input);
          const title = relationTitles(db, records);
          return {
            start,
            nextCursor,
            rows: rows.map(row => ({
              ...projectRow(row, columns, access, title),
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
          const updates = rows
            .filter(row => reusable.get(row.id) !== row.revision)
            .map(({ id }) => {
              const row = records.read(id);
              if (!row) throw new Error('无法读取当前窗口的记录。');
              return {
                ...projectRow(row, columns, access, title),
                ...(tasks ? { task: tasks.row(row) } : {}),
              };
            });
          return { start, nextCursor, rowIds: rows.map(row => row.id), updates };
        })
        .deferred();
    },
    async count(input) {
      return records.count(queryFor(input).query).total;
    },
    async locate(input, id) {
      const { query } = queryFor(input);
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
    subscribeTable(id, listener) {
      layoutFor(id);
      return subscribeTable(records, id, listener);
    },
    subscribe(id, listener) {
      layoutFor(id);
      return subscribeTable(records, id, event => event.rows?.forEach(listener));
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
      const problem =
        projectTasks && statusEditProblem(db, projectId, layout, row, { [columnId]: parsed.value });
      const change = {
        id: rowId,
        expectedRevision: expectedVersion,
        cells: { [columnId]: { value: parsed.value } },
      };
      const result = problem
        ? createWorkspaceWriteTransaction(db, () => {
            const revoked = records.revokeClaim(event, change);
            if (revoked.kind === 'written') {
              const label = col.options?.find(option => option.id === parsed.value)?.name;
              const reason = label
                ? `用户将状态改为「${label}」，收回领取。`
                : '用户清空状态，收回领取。';
              saveReview(
                db,
                containerId,
                rowId,
                revoked.receipt.revision,
                'reclaim',
                reason,
                crypto.randomUUID()
              );
            }
            return revoked;
          })()
        : records.write({ kind: 'set', ...change });
      if (result.kind === 'written') {
        const version = result.receipt.revision;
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

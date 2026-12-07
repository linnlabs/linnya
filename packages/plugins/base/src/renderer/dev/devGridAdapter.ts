import { sleep } from '@linnya/foundation';
import type { JsonValue } from '@app/schemas';
import type {
  BaseRowChange,
  BaseRowQuery,
  BaseRowWindowSource,
  BaseWindowRow,
} from '@plugin/base/shared';
import { equalityTerms } from '../../shared/features/rowWindow/filter';
import type {
  BaseGridMutationPort,
  GridBatchCellIssue,
  GridBatchWriteRequest,
  GridBatchWriteResult,
} from '../features/grid';

interface DevGridFixtureOptions {
  readonly rows: number;
  readonly columns: number;
  readonly delayMs: number;
}

type SampleValue = string | number | null;

interface EditedRow {
  readonly version: number;
  readonly cells: Map<string, SampleValue>;
}

function natural(value: number, name: string): number {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(`${name} 必须是非负整数。`);
  }
  return value;
}

function compareSample(a: SampleValue, b: SampleValue): number {
  if (a === b) return 0;
  if (a === null) return -1;
  if (b === null) return 1;
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  if (typeof a === 'string' && typeof b === 'string') return a < b ? -1 : 1;
  return typeof a === 'number' ? -1 : 1;
}

function isSampleValue(value: JsonValue): value is SampleValue {
  return value === null || typeof value === 'string' || typeof value === 'number';
}

/**
 * 开发页专用内存数据源与原子批量写回端口：
 * - 未排序/未筛选时仍按百万行 O(1) 合成，不影响性能压测；
 * - 完整实现原子成批写入（全成或全退），用于验证粘贴、填充、筛选/排序后粘贴与错误逐格标注。
 */
export function createDevGridFixture(options: DevGridFixtureOptions) {
  const rows = natural(options.rows, 'rows');
  const columns = natural(options.columns, 'columns');
  const delay = natural(options.delayMs, 'delayMs');
  const containerId = 'sample';
  const columnIds = Array.from({ length: columns }, (_, index) => `c${index}`);
  const columnIndex = new Map(columnIds.map((id, index) => [id, index]));
  const edited = new Map<number, EditedRow>();
  const listeners = new Set<(change: BaseRowChange) => void>();
  let sorted: { key: string; indices: number[] } | undefined;

  function requireContainer(id: string): void {
    if (id !== containerId) throw new RangeError('找不到合成数据容器。');
  }

  function requireColumn(id: string): number {
    const index = columnIndex.get(id);
    if (index === undefined) throw new RangeError(`找不到合成列 ${id}。`);
    return index;
  }

  function rowNumber(rowId: string): number | null {
    const index = Number(rowId.slice(1));
    return Number.isSafeInteger(index) && index >= 0 && index < rows && rowId === `r${index}`
      ? index
      : null;
  }

  function valueAt(row: number, column: number): SampleValue {
    const written = edited.get(row)?.cells.get(columnIds[column]);
    if (written !== undefined) return written;
    if (column === 0) return `资料 ${row + 1}`;
    if (column % 2 === 1) return (row * 37 + column) % 100000;
    return `分组 ${(row + column) % 17}`;
  }

  function orderFor(query: BaseRowQuery) {
    requireContainer(query.containerId);
    const terms = equalityTerms(query.filter).map(t => ({
      ...t,
      column: requireColumn(t.fieldId),
    }));
    if (!query.sorts.length && !terms.length) return undefined;
    const keys = query.sorts.map(
      sort => [requireColumn(sort.columnId), sort.direction === 'asc' ? 1 : -1] as const
    );
    const key = JSON.stringify([keys, terms]);
    if (sorted?.key !== key) {
      const indices = Array.from({ length: rows }, (_, index) => index).filter(i =>
        terms.every(t => {
          const value = valueAt(i, t.column);
          if (typeof value === 'string' && typeof t.value === 'string') {
            return (
              value.normalize('NFKC').toLowerCase() === t.value.normalize('NFKC').toLowerCase()
            );
          }
          return value === t.value;
        })
      );
      indices.sort((a, b) => {
        for (const [column, direction] of keys) {
          const cmp = compareSample(valueAt(a, column), valueAt(b, column));
          if (cmp !== 0) return direction * cmp;
        }
        return a - b;
      });
      sorted = { key, indices };
    }
    return sorted;
  }

  const source: BaseRowWindowSource = {
    async readWindow(query) {
      const { window } = query;
      if (natural(window.limit, 'limit') === 0) throw new RangeError('窗口至少要请求一行。');
      const projection = query.columnIds.map(id => [id, requireColumn(id)] as const);
      if (delay > 0) await sleep(delay);
      const order = orderFor(query);
      const prefix = `${order?.key ?? 'manual'}:`;
      const total = order?.indices.length ?? rows;
      let start: number;
      if (window.kind === 'range') {
        start = Math.min(total, natural(window.start, 'start'));
      } else {
        const offset = window.after.slice(prefix.length);
        const next = Number(offset);
        if (
          !window.after.startsWith(prefix) ||
          !Number.isSafeInteger(next) ||
          next < 0 ||
          String(next) !== offset
        ) {
          throw new RangeError('游标不属于当前窗口查询。');
        }
        start = Math.min(next, total);
      }
      const page: BaseWindowRow[] = [];
      for (let i = start; i < Math.min(total, start + window.limit); i += 1) {
        const index = order ? order.indices[i] : i;
        page.push({
          rowId: `r${index}`,
          version: edited.get(index)?.version ?? 1,
          cells: Object.fromEntries(projection.map(([id, column]) => [id, valueAt(index, column)])),
        });
      }
      const nextCursor = start + page.length < total ? prefix + (start + page.length) : null;
      return { start, rows: page, nextCursor };
    },
    async count(query) {
      return orderFor(query)?.indices.length ?? rows;
    },
    async locate(query, rowId) {
      const order = orderFor(query);
      const index = rowNumber(rowId);
      if (index === null || !order) return index;
      const position = order.indices.indexOf(index);
      return position < 0 ? null : position;
    },
    subscribe(id, listener) {
      requireContainer(id);
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    async writeCell({ containerId: id, rowId, columnId, expectedVersion, value }) {
      const index = rowNumber(rowId);
      if (id !== containerId || index === null || !columnIndex.has(columnId)) {
        return { ok: false, code: 'not_found', message: '找不到目标单元格。' };
      }
      const current = edited.get(index);
      if (expectedVersion !== (current?.version ?? 1)) {
        return { ok: false, code: 'version_conflict', message: '行版本已变化，请重新读取。' };
      }
      if (!isSampleValue(value)) {
        return { ok: false, code: 'invalid_value', message: '合成数据只接受文字、数字或空值。' };
      }
      const version = expectedVersion + 1;
      const cells = current?.cells ?? new Map<string, SampleValue>();
      cells.set(columnId, value);
      edited.set(index, { version, cells });
      sorted = undefined;
      for (const listener of listeners) listener({ containerId, rowId, version });
      return { ok: true, result: { rowId, columnId, version } };
    },
  };

  const mutationPort: BaseGridMutationPort = {
    async writeCellBatch(request: GridBatchWriteRequest): Promise<GridBatchWriteResult> {
      if (request.containerId !== containerId) {
        return {
          ok: false,
          message: '找不到目标数据容器，未写入任何单元格。',
          issues: [],
        };
      }

      // 阶段 1：整批预校验，任何一格不合法或版本过期都整批退回、零写入。
      const issues: GridBatchCellIssue[] = [];
      const validated: Array<{
        readonly rowIndex: number;
        readonly index: number;
        readonly rowId: string;
        readonly columnId: string;
        readonly expectedVersion: number;
        readonly value: SampleValue;
      }> = [];

      for (const change of request.changes) {
        const index = rowNumber(change.rowId);
        if (index === null || !columnIndex.has(change.columnId)) {
          issues.push({
            rowIndex: change.rowIndex,
            rowId: change.rowId,
            columnId: change.columnId,
            code: 'not_found',
            message: '找不到目标单元格',
          });
          continue;
        }
        const currentVersion = edited.get(index)?.version ?? 1;
        if (change.expectedVersion !== currentVersion) {
          issues.push({
            rowIndex: change.rowIndex,
            rowId: change.rowId,
            columnId: change.columnId,
            code: 'version_conflict',
            message: '行版本已变化，请重新读取后再试',
          });
          continue;
        }
        if (!isSampleValue(change.value)) {
          issues.push({
            rowIndex: change.rowIndex,
            rowId: change.rowId,
            columnId: change.columnId,
            code: 'invalid_value',
            message: '合成数据只接受文字、数字或空值',
          });
          continue;
        }
        validated.push({
          rowIndex: change.rowIndex,
          index,
          rowId: change.rowId,
          columnId: change.columnId,
          expectedVersion: change.expectedVersion,
          value: change.value,
        });
      }

      if (issues.length > 0) {
        return {
          ok: false,
          message: `整批未写入：发现 ${issues.length} 处问题（首处：${issues[0].message}）`,
          issues,
        };
      }

      // 阶段 2：一次性提交整批变更，每行只递增一次版本。
      const nextVersionByRow = new Map<number, number>();
      const touchedRowIds: Array<{ rowId: string; version: number }> = [];
      for (const item of validated) {
        let nextVersion = nextVersionByRow.get(item.index);
        const existing = edited.get(item.index);
        if (nextVersion === undefined) {
          nextVersion = (existing?.version ?? 1) + 1;
          nextVersionByRow.set(item.index, nextVersion);
          touchedRowIds.push({ rowId: item.rowId, version: nextVersion });
        }
        const cells = existing?.cells ?? new Map<string, SampleValue>();
        cells.set(item.columnId, item.value);
        edited.set(item.index, { version: nextVersion, cells });
      }
      sorted = undefined;
      for (const touched of touchedRowIds) {
        for (const listener of listeners) {
          listener({ containerId, rowId: touched.rowId, version: touched.version });
        }
      }

      return {
        ok: true,
        receipts: validated.map(item => ({
          rowId: item.rowId,
          columnId: item.columnId,
          version: nextVersionByRow.get(item.index)!,
        })),
      };
    },
  };

  return { containerId, columnIds, source, mutationPort };
}

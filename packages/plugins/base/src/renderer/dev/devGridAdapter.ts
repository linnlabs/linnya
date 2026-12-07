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
  BaseGridColumn,
  BaseGridMutationPort,
  GridBatchCellIssue,
  GridBatchWriteRequest,
  GridBatchWriteResult,
  GridColumnHideRequest,
  GridColumnReorderRequest,
  GridColumnResizeRequest,
  GridDeleteRowsRequest,
  GridInsertRowRequest,
  GridReorderRowsRequest,
  GridStructureMutationResult,
} from '../features/grid';

interface DevGridFixtureOptions {
  readonly rows: number;
  readonly columns: number;
  readonly delayMs: number;
  readonly onColumnResize?: (request: GridColumnResizeRequest) => void;
  readonly onColumnReorder?: (request: GridColumnReorderRequest) => void;
  readonly onColumnHide?: (request: GridColumnHideRequest) => void;
}

type SampleValue = string | number | null;

interface RowRecordState {
  version: number;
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
 * 开发页专用内存数据源与窄变更端口：
 * - 未触发行增删拖序前维持百万行 O(1) 合成读数，不影响性能压测；
 * - 完整实现原子批量写回以及列宽/列序/隐藏列与行新增/删除/手动拖序。
 */
export function createDevGridFixture(options: DevGridFixtureOptions) {
  const initialRows = natural(options.rows, 'rows');
  const columns = natural(options.columns, 'columns');
  const delay = natural(options.delayMs, 'delayMs');
  const containerId = 'sample';
  const columnIds = Array.from({ length: columns }, (_, index) => `c${index}`);
  const columnIndex = new Map(columnIds.map((id, index) => [id, index]));

  // 未执行行结构变更前 manualOrder 为 null，按 r0..r{initialRows-1} 算术直查。
  let manualOrder: string[] | null = null;
  let nextInsertedSeq = 0;
  const recordById = new Map<string, RowRecordState>();
  const deletedRowIds = new Set<string>();
  const listeners = new Set<(change: BaseRowChange) => void>();
  let cachedQueryOrder: { key: string; rowIds: string[] } | undefined;

  function requireContainer(id: string): void {
    if (id !== containerId) throw new RangeError('找不到合成数据容器。');
  }

  function requireColumn(id: string): number {
    const index = columnIndex.get(id);
    if (index === undefined) throw new RangeError(`找不到合成列 ${id}。`);
    return index;
  }

  function parseSyntheticIndex(rowId: string): number | null {
    if (!rowId.startsWith('r')) return null;
    const raw = rowId.slice(1);
    if (!/^\d+$/.test(raw)) return null;
    const index = Number(raw);
    return Number.isSafeInteger(index) && index >= 0 && index < initialRows ? index : null;
  }

  function rowExists(rowId: string): boolean {
    if (deletedRowIds.has(rowId)) return false;
    if (recordById.has(rowId)) return true;
    return parseSyntheticIndex(rowId) !== null;
  }

  function ensureManualOrder(): string[] {
    if (!manualOrder) {
      manualOrder = Array.from({ length: initialRows }, (_, i) => `r${i}`);
    }
    return manualOrder;
  }

  function valueForSynthetic(synthetic: number, rowId: string, colIdx: number): SampleValue {
    if (recordById.size > 0) {
      const written = recordById.get(rowId)?.cells.get(columnIds[colIdx]);
      if (written !== undefined) return written;
    }
    if (colIdx === 0) return `资料 ${synthetic + 1}`;
    if (colIdx % 2 === 1) return (synthetic * 37 + colIdx) % 100000;
    return `分组 ${(synthetic + colIdx) % 17}`;
  }

  function valueForRowId(rowId: string, colIdx: number): SampleValue {
    const written = recordById.get(rowId)?.cells.get(columnIds[colIdx]);
    if (written !== undefined) return written;
    const synthetic = parseSyntheticIndex(rowId);
    if (synthetic === null) {
      return colIdx === 0 ? '' : null;
    }
    return valueForSynthetic(synthetic, rowId, colIdx);
  }

  function versionForRowId(rowId: string): number {
    return recordById.get(rowId)?.version ?? 1;
  }

  function invalidateOrder(): void {
    cachedQueryOrder = undefined;
  }

  function emitChange(rowId: string, version: number): void {
    for (const listener of listeners) {
      listener({ containerId, rowId, version });
    }
  }

  function resolveQueryOrder(query: BaseRowQuery): string[] | null {
    requireContainer(query.containerId);
    const terms = equalityTerms(query.filter).map(t => ({
      ...t,
      column: requireColumn(t.fieldId),
    }));
    if (!query.sorts.length && !terms.length) {
      return manualOrder;
    }

    const keys = query.sorts.map(
      sort => [requireColumn(sort.columnId), sort.direction === 'asc' ? 1 : -1] as const
    );
    const key = JSON.stringify([keys, terms, manualOrder ? manualOrder.length : initialRows]);
    if (cachedQueryOrder?.key !== key) {
      const baseRowIds =
        manualOrder ?? Array.from({ length: initialRows }, (_, index) => `r${index}`);
      const filtered = baseRowIds.filter(rowId =>
        terms.every(t => {
          const value = valueForRowId(rowId, t.column);
          if (typeof value === 'string' && typeof t.value === 'string') {
            return (
              value.normalize('NFKC').toLowerCase() === t.value.normalize('NFKC').toLowerCase()
            );
          }
          return value === t.value;
        })
      );
      if (keys.length > 0) {
        const positionIndex = new Map(baseRowIds.map((id, idx) => [id, idx]));
        filtered.sort((a, b) => {
          for (const [column, direction] of keys) {
            const cmp = compareSample(valueForRowId(a, column), valueForRowId(b, column));
            if (cmp !== 0) return direction * cmp;
          }
          return (positionIndex.get(a) ?? 0) - (positionIndex.get(b) ?? 0);
        });
      }
      cachedQueryOrder = { key, rowIds: filtered };
    }
    return cachedQueryOrder.rowIds;
  }

  const source: BaseRowWindowSource = {
    async readWindow(query) {
      const { window } = query;
      if (natural(window.limit, 'limit') === 0) throw new RangeError('窗口至少要请求一行。');
      const projection = query.columnIds.map(id => [id, requireColumn(id)] as const);
      if (delay > 0) await sleep(delay);

      const orderedIds = resolveQueryOrder(query);
      const total = orderedIds ? orderedIds.length : initialRows;
      const prefix = `${orderedIds ? 'ordered' : 'manual'}:`;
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
        if (!orderedIds) {
          const rowId = `r${i}`;
          const cells: Record<string, SampleValue> = {};
          for (let p = 0; p < projection.length; p += 1) {
            const [id, colIdx] = projection[p];
            cells[id] = valueForSynthetic(i, rowId, colIdx);
          }
          page.push({
            rowId,
            version: recordById.size > 0 ? versionForRowId(rowId) : 1,
            cells,
          });
        } else {
          const rowId = orderedIds[i];
          page.push({
            rowId,
            version: versionForRowId(rowId),
            cells: Object.fromEntries(
              projection.map(([id, column]) => [id, valueForRowId(rowId, column)])
            ),
          });
        }
      }
      const nextCursor = start + page.length < total ? prefix + (start + page.length) : null;
      return { start, rows: page, nextCursor };
    },
    async count(query) {
      const orderedIds = resolveQueryOrder(query);
      return orderedIds ? orderedIds.length : initialRows;
    },
    async locate(query, rowId) {
      if (!rowExists(rowId)) return null;
      const orderedIds = resolveQueryOrder(query);
      if (!orderedIds) return parseSyntheticIndex(rowId);
      const position = orderedIds.indexOf(rowId);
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
      if (id !== containerId || !rowExists(rowId) || !columnIndex.has(columnId)) {
        return { ok: false, code: 'not_found', message: '找不到目标单元格。' };
      }
      const currentVersion = versionForRowId(rowId);
      if (expectedVersion !== currentVersion) {
        return { ok: false, code: 'version_conflict', message: '行版本已变化，请重新读取。' };
      }
      if (!isSampleValue(value)) {
        return { ok: false, code: 'invalid_value', message: '合成数据只接受文字、数字或空值。' };
      }
      const version = expectedVersion + 1;
      const existing = recordById.get(rowId);
      const cells = existing?.cells ?? new Map<string, SampleValue>();
      cells.set(columnId, value);
      recordById.set(rowId, { version, cells });
      invalidateOrder();
      emitChange(rowId, version);
      return { ok: true, result: { rowId, columnId, version } };
    },
  };

  const mutationPort: BaseGridMutationPort = {
    async writeCellBatch(request: GridBatchWriteRequest): Promise<GridBatchWriteResult> {
      if (request.containerId !== containerId) {
        return { ok: false, message: '找不到目标数据容器，未写入任何单元格。', issues: [] };
      }

      const issues: GridBatchCellIssue[] = [];
      const validated: Array<{
        readonly rowIndex: number;
        readonly rowId: string;
        readonly columnId: string;
        readonly value: SampleValue;
      }> = [];

      for (const change of request.changes) {
        if (!rowExists(change.rowId) || !columnIndex.has(change.columnId)) {
          issues.push({
            rowIndex: change.rowIndex,
            rowId: change.rowId,
            columnId: change.columnId,
            code: 'not_found',
            message: '找不到目标单元格',
          });
          continue;
        }
        const currentVersion = versionForRowId(change.rowId);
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
          rowId: change.rowId,
          columnId: change.columnId,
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

      const nextVersionByRow = new Map<string, number>();
      for (const item of validated) {
        let nextVersion = nextVersionByRow.get(item.rowId);
        const existing = recordById.get(item.rowId);
        if (nextVersion === undefined) {
          nextVersion = versionForRowId(item.rowId) + 1;
          nextVersionByRow.set(item.rowId, nextVersion);
        }
        const cells = existing?.cells ?? new Map<string, SampleValue>();
        cells.set(item.columnId, item.value);
        recordById.set(item.rowId, { version: nextVersion, cells });
      }
      invalidateOrder();
      for (const [rowId, version] of nextVersionByRow) {
        emitChange(rowId, version);
      }
      return {
        ok: true,
        receipts: validated.map(item => ({
          rowId: item.rowId,
          columnId: item.columnId,
          version: nextVersionByRow.get(item.rowId)!,
        })),
      };
    },

    async resizeColumn(request: GridColumnResizeRequest): Promise<GridStructureMutationResult> {
      options.onColumnResize?.(request);
      return { ok: true };
    },

    async reorderColumns(request: GridColumnReorderRequest): Promise<GridStructureMutationResult> {
      options.onColumnReorder?.(request);
      return { ok: true };
    },

    async hideColumn(request: GridColumnHideRequest): Promise<GridStructureMutationResult> {
      options.onColumnHide?.(request);
      return { ok: true };
    },

    async insertRowBelow(
      request: GridInsertRowRequest
    ): Promise<GridStructureMutationResult<{ readonly rowId: string }>> {
      if (request.containerId !== containerId) {
        return { ok: false, message: '找不到目标数据容器。' };
      }
      const order = ensureManualOrder();
      nextInsertedSeq += 1;
      const newRowId = `r_new_${nextInsertedSeq}`;
      const cells = new Map<string, SampleValue>([[columnIds[0], `新记录 ${nextInsertedSeq}`]]);
      recordById.set(newRowId, { version: 1, cells });

      const afterIdx = request.afterRowId ? order.indexOf(request.afterRowId) : -1;
      if (afterIdx >= 0) {
        order.splice(afterIdx + 1, 0, newRowId);
      } else {
        order.push(newRowId);
      }
      invalidateOrder();
      emitChange(newRowId, 1);
      return { ok: true, data: { rowId: newRowId } };
    },

    async deleteRows(
      request: GridDeleteRowsRequest
    ): Promise<GridStructureMutationResult<{ readonly deletedCount: number }>> {
      if (request.containerId !== containerId) {
        return { ok: false, message: '找不到目标数据容器。' };
      }
      const order = ensureManualOrder();
      const targetSet = new Set(request.rowIds);
      let deletedCount = 0;
      const nextOrder: string[] = [];
      for (const rowId of order) {
        if (targetSet.has(rowId)) {
          deletedRowIds.add(rowId);
          recordById.delete(rowId);
          deletedCount += 1;
        } else {
          nextOrder.push(rowId);
        }
      }
      manualOrder = nextOrder;
      invalidateOrder();
      if (deletedCount > 0 && request.rowIds[0]) {
        emitChange(request.rowIds[0], 0);
      }
      return { ok: true, data: { deletedCount } };
    },

    async reorderRows(request: GridReorderRowsRequest): Promise<GridStructureMutationResult> {
      if (request.containerId !== containerId) {
        return { ok: false, message: '找不到目标数据容器。' };
      }
      const order = ensureManualOrder();
      const movingSet = new Set(request.rowIds);
      const movingExisting = order.filter(id => movingSet.has(id));
      if (movingExisting.length === 0) {
        return { ok: false, message: '未找到待移动的行。' };
      }
      const remaining = order.filter(id => !movingSet.has(id));

      let insertIdx = 0;
      if (request.afterRowId !== null) {
        const afterIdx = remaining.indexOf(request.afterRowId);
        if (afterIdx < 0) return { ok: false, message: '目标位置的前置行不存在。' };
        insertIdx = afterIdx + 1;
      } else if (request.beforeRowId !== null) {
        const beforeIdx = remaining.indexOf(request.beforeRowId);
        if (beforeIdx < 0) return { ok: false, message: '目标位置的后置行不存在。' };
        insertIdx = beforeIdx;
      }

      remaining.splice(insertIdx, 0, ...movingExisting);
      manualOrder = remaining;
      invalidateOrder();
      emitChange(movingExisting[0], versionForRowId(movingExisting[0]));
      return { ok: true };
    },
  };

  return { containerId, columnIds, source, mutationPort };
}

export function applyDevColumnResize(
  columns: readonly BaseGridColumn[],
  columnId: string,
  width: number
): readonly BaseGridColumn[] {
  return columns.map(col => (col.id === columnId ? { ...col, width } : col));
}

export function applyDevColumnReorder(
  columns: readonly BaseGridColumn[],
  orderedColumnIds: readonly string[]
): readonly BaseGridColumn[] {
  const byId = new Map(columns.map(col => [col.id, col]));
  const next: BaseGridColumn[] = [];
  for (const id of orderedColumnIds) {
    const col = byId.get(id);
    if (col) next.push(col);
  }
  return next;
}

export function applyDevColumnHide(
  columns: readonly BaseGridColumn[],
  columnId: string
): readonly BaseGridColumn[] {
  return columns.filter(col => col.id !== columnId);
}

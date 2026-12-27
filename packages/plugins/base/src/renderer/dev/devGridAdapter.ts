import { sleep } from '@linnya/foundation';
import type { JsonValue } from '@app/schemas';
import type {
  BaseColumnStatistics,
  BaseGridOperations,
  BaseRowChange,
  BaseRowQuery,
  BaseRowWindowSource,
  BaseView,
  BaseWindowRow,
} from '@plugin/base/shared';
import { resolveFilter } from '../../shared/features/rowWindow/filter';
import { DEFAULT_MAX_PASTE_ROWS, type BaseGridColumn } from '../features/grid';
import { createDevColumnOperations, type DevColumnChangeEvent } from './devColumnOperations';

export type { DevColumnChangeEvent };

interface DevGridFixtureOptions {
  readonly rows: number;
  readonly columns: number;
  readonly delayMs: number;
  readonly containerId?: string;
  readonly stalePreviewOnce?: boolean;
  readonly onSaveViewColumns?: (visibleColumns: BaseView['visibleColumns']) => void;
  readonly onColumnChange?: (change: DevColumnChangeEvent) => void;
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
 * 开发页专用内存数据源：
 * - 未触发行增删拖序前维持百万行 O(1) 合成读数，不影响性能压测；
 * - 通过共享合同 `source.operations` 完整实现原子批量写回、视图列布局保存以及行新增/删除/手动拖序。
 */
export function createDevGridFixture(options: DevGridFixtureOptions) {
  const initialRows = natural(options.rows, 'rows');
  const columns = natural(options.columns, 'columns');
  const delay = natural(options.delayMs, 'delayMs');
  const containerId = options.containerId ?? 'sample';
  const columnIds = Array.from({ length: columns }, (_, index) => `c${index}`);
  const columnIndex = new Map(columnIds.map((id, index) => [id, index]));

  // 未执行行结构变更前 manualOrder 为 null，按 r0..r{initialRows-1} 算术直查。
  let manualOrder: string[] | null = null;
  let nextInsertedSeq = 0;
  let layoutRevision = 1;
  const viewId = 'view_dev';
  const recordById = new Map<string, RowRecordState>();
  const trashedById = new Map<
    string,
    { readonly version: number; readonly prevIndex: number; readonly cells: Map<string, SampleValue> }
  >();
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
    if (trashedById.has(rowId)) return false;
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
    const resolvedFilter =
      query.filter &&
      resolveFilter(
        query.filter,
        () => true,
        () => {}
      );
    const terms = (resolvedFilter?.terms ?? []).flatMap(term =>
      !('terms' in term) && term.kind === 'equals'
        ? [{ fieldId: term.fieldId, value: term.value, column: requireColumn(term.fieldId) }]
        : []
    );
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

  const operations: BaseGridOperations = {
    async writeCells(request) {
      if (request.containerId !== containerId) {
        return {
          ok: false,
          code: 'not_found',
          message: '找不到目标数据容器，未写入任何单元格。',
          cells: [],
        };
      }
      const distinctRows = new Set(request.cells.map(cell => cell.rowId));
      if (distinctRows.size === 0 || distinctRows.size > DEFAULT_MAX_PASTE_ROWS) {
        return {
          ok: false,
          code: 'invalid_batch_size',
          message: `单次批量写入上限为 ${DEFAULT_MAX_PASTE_ROWS} 行，未写入任何单元格。`,
          cells: [],
        };
      }

      const failureCodeByIndex = new Map<number, string>();
      let firstCode = 'rejected';
      let firstMessage = '批量写入失败，未写入任何单元格。';
      const validated: Array<{
        readonly rowId: string;
        readonly columnId: string;
        readonly value: SampleValue;
      }> = [];
      const cellsByRow = new Map<string, Array<(typeof request.cells)[number]>>();
      for (const cell of request.cells) {
        const rowCells = cellsByRow.get(cell.rowId);
        if (rowCells) rowCells.push(cell);
        else cellsByRow.set(cell.rowId, [cell]);
      }
      const expectedRewrite = new Set<string>();
      for (const [rowId, rowCells] of cellsByRow) {
        if (!rowExists(rowId)) continue;
        const currentVersion = versionForRowId(rowId);
        if (rowCells.every(cell => cell.expectedVersion === currentVersion)) continue;
        const allExpectedMatch = rowCells.every(cell => {
          if (cell.expectedValue === undefined || !columnIndex.has(cell.columnId)) return false;
          return valueForRowId(rowId, requireColumn(cell.columnId)) === cell.expectedValue;
        });
        if (allExpectedMatch) expectedRewrite.add(rowId);
      }

      for (let i = 0; i < request.cells.length; i += 1) {
        const cell = request.cells[i];
        if (!rowExists(cell.rowId) || !columnIndex.has(cell.columnId)) {
          failureCodeByIndex.set(i, 'not_found');
          if (failureCodeByIndex.size === 1) {
            firstCode = 'not_found';
            firstMessage = '找不到目标单元格。';
          }
          continue;
        }
        const currentVersion = versionForRowId(cell.rowId);
        if (cell.expectedVersion !== currentVersion && !expectedRewrite.has(cell.rowId)) {
          failureCodeByIndex.set(i, 'version_conflict');
          if (failureCodeByIndex.size === 1) {
            firstCode = 'version_conflict';
            firstMessage = '行版本已变化，请重新读取后再试。';
          }
          continue;
        }
        if (!isSampleValue(cell.value)) {
          failureCodeByIndex.set(i, 'invalid_value');
          if (failureCodeByIndex.size === 1) {
            firstCode = 'invalid_value';
            firstMessage = '合成数据只接受文字、数字或空值。';
          }
          continue;
        }
        validated.push({
          rowId: cell.rowId,
          columnId: cell.columnId,
          value: cell.value,
        });
      }

      if (failureCodeByIndex.size > 0) {
        return {
          ok: false,
          code: firstCode,
          message: firstMessage,
          cells: request.cells.map((cell, index) => ({
            rowId: cell.rowId,
            columnId: cell.columnId,
            code: failureCodeByIndex.get(index) ?? 'rolled_back',
          })),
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
        result: validated.map(item => ({
          rowId: item.rowId,
          columnId: item.columnId,
          version: nextVersionByRow.get(item.rowId)!,
          value: item.value,
        })),
      };
    },

    async saveViewColumns(request) {
      if (request.containerId !== containerId) {
        return { ok: false, code: 'not_found', message: '找不到目标数据容器。' };
      }
      if (request.expectedLayoutRevision !== layoutRevision) {
        return { ok: false, code: 'version_conflict', message: '视图布局已变更，请刷新后重试。' };
      }
      options.onSaveViewColumns?.(request.visibleColumns);
      layoutRevision += 1;
      return {
        ok: true,
        result: { viewId: request.viewId ?? viewId, revision: layoutRevision },
      };
    },

    async addRow(request) {
      if (request.containerId !== containerId) {
        return { ok: false, code: 'not_found', message: '找不到目标数据容器。' };
      }
      const order = ensureManualOrder();
      nextInsertedSeq += 1;
      const newRowId = `r_new_${nextInsertedSeq}`;
      const cells = new Map<string, SampleValue>([[columnIds[0], `新记录 ${nextInsertedSeq}`]]);
      if (request.cells) {
        for (const [colId, val] of Object.entries(request.cells)) {
          if (val !== undefined && isSampleValue(val)) {
            cells.set(colId, val);
          }
        }
      }
      recordById.set(newRowId, { version: 1, cells });

      if (request.afterRowId === null) {
        order.unshift(newRowId);
      } else {
        const afterIdx = order.indexOf(request.afterRowId);
        if (afterIdx >= 0) {
          order.splice(afterIdx + 1, 0, newRowId);
        } else {
          order.push(newRowId);
        }
      }
      invalidateOrder();
      emitChange(newRowId, 1);
      return { ok: true, result: { rowId: newRowId, version: 1 } };
    },

    async duplicateRow(request) {
      if (request.containerId !== containerId) {
        return { ok: false, code: 'not_found', message: '找不到目标数据容器。' };
      }
      if (!rowExists(request.rowId)) {
        return { ok: false, code: 'not_found', message: '找不到目标行。' };
      }
      if (request.expectedVersion !== versionForRowId(request.rowId)) {
        return { ok: false, code: 'version_conflict', message: '行版本已变化，请刷新后再试。' };
      }
      const order = ensureManualOrder();
      nextInsertedSeq += 1;
      const newRowId = `r_dup_${nextInsertedSeq}`;
      const cells = new Map<string, SampleValue>();
      for (let c = 0; c < columnIds.length; c += 1) {
        cells.set(columnIds[c], valueForRowId(request.rowId, c));
      }
      recordById.set(newRowId, { version: 1, cells });
      const idx = order.indexOf(request.rowId);
      if (idx >= 0) {
        order.splice(idx + 1, 0, newRowId);
      } else {
        order.push(newRowId);
      }
      invalidateOrder();
      emitChange(newRowId, 1);
      return { ok: true, result: { rowId: newRowId, version: 1 } };
    },

    async deleteRows(request) {
      if (request.containerId !== containerId) {
        return { ok: false, code: 'not_found', message: '找不到目标数据容器。' };
      }
      if (request.rows.length === 0 || request.rows.length > DEFAULT_MAX_PASTE_ROWS) {
        return { ok: false, code: 'invalid_batch_size', message: '单次批量删除限于 1 至 500 行。' };
      }
      const seen = new Set<string>();
      for (const target of request.rows) {
        if (seen.has(target.rowId) || !rowExists(target.rowId)) {
          return { ok: false, code: 'not_found', message: '找不到目标行。' };
        }
        seen.add(target.rowId);
        if (target.expectedVersion !== versionForRowId(target.rowId)) {
          return { ok: false, code: 'version_conflict', message: '行版本已变化，请刷新后再试。' };
        }
      }
      const order = ensureManualOrder();
      const receipts: { readonly rowId: string; readonly version: number }[] = [];
      for (const target of request.rows) {
        const idx = order.indexOf(target.rowId);
        if (idx >= 0) order.splice(idx, 1);
        const nextVersion = versionForRowId(target.rowId) + 1;
        const cells = new Map(recordById.get(target.rowId)?.cells ?? []);
        trashedById.set(target.rowId, { version: nextVersion, prevIndex: Math.max(0, idx), cells });
        recordById.delete(target.rowId);
        receipts.push({ rowId: target.rowId, version: nextVersion });
      }
      invalidateOrder();
      for (const item of receipts) emitChange(item.rowId, item.version);
      return { ok: true, result: receipts };
    },

    async deleteRow(request) {
      const batch = await operations.deleteRows!({
        containerId: request.containerId,
        rows: [{ rowId: request.rowId, expectedVersion: request.expectedVersion }],
      });
      if (!batch.ok) return batch;
      return { ok: true, result: batch.result[0] };
    },

    async restoreRows(request) {
      if (request.containerId !== containerId) {
        return { ok: false, code: 'not_found', message: '找不到目标数据容器。' };
      }
      if (request.rows.length === 0 || request.rows.length > DEFAULT_MAX_PASTE_ROWS) {
        return { ok: false, code: 'invalid_batch_size', message: '单次批量恢复限于 1 至 500 行。' };
      }
      const seen = new Set<string>();
      for (const target of request.rows) {
        if (seen.has(target.rowId)) {
          return { ok: false, code: 'invalid_input', message: '选区中有重复的行。' };
        }
        seen.add(target.rowId);
        const trashed = trashedById.get(target.rowId);
        if (!trashed) {
          return { ok: false, code: 'record_unavailable', message: '目标行已不在回收站。' };
        }
      }
      const order = ensureManualOrder();
      const restoredVersions = new Map<string, number>();
      for (let i = request.rows.length - 1; i >= 0; i -= 1) {
        const target = request.rows[i];
        const trashed = trashedById.get(target.rowId)!;
        const insertAt = Math.min(trashed.prevIndex, order.length);
        order.splice(insertAt, 0, target.rowId);
        // 回收站里的行内容不会被别人修改，只可能被系统列补值，按这一行现在的版本恢复。
        const nextVersion = trashed.version + 1;
        trashedById.delete(target.rowId);
        recordById.set(target.rowId, { version: nextVersion, cells: new Map(trashed.cells) });
        restoredVersions.set(target.rowId, nextVersion);
      }
      const receipts = request.rows.map(target => ({
        rowId: target.rowId,
        version: restoredVersions.get(target.rowId)!,
      }));
      invalidateOrder();
      for (const item of receipts) emitChange(item.rowId, item.version);
      return { ok: true, result: receipts };
    },

    async restoreRow(request) {
      const batch = await operations.restoreRows!({
        containerId: request.containerId,
        rows: [{ rowId: request.rowId, expectedVersion: request.expectedVersion }],
      });
      if (!batch.ok) return batch;
      return { ok: true, result: batch.result[0] };
    },

    async moveRows(request) {
      if (request.containerId !== containerId) {
        return { ok: false, code: 'not_found', message: '找不到目标数据容器。' };
      }
      if (request.rows.length === 0 || request.rows.length > DEFAULT_MAX_PASTE_ROWS) {
        return { ok: false, code: 'invalid_batch_size', message: '单次批量移动限于 1 至 500 行。' };
      }
      const movingSet = new Set<string>();
      for (const target of request.rows) {
        if (movingSet.has(target.rowId) || !rowExists(target.rowId)) {
          return { ok: false, code: 'not_found', message: '找不到待移动的行。' };
        }
        movingSet.add(target.rowId);
        if (target.expectedVersion !== versionForRowId(target.rowId)) {
          return { ok: false, code: 'version_conflict', message: '行版本已变化，请刷新后再试。' };
        }
      }
      if (request.afterRowId !== null && (movingSet.has(request.afterRowId) || !rowExists(request.afterRowId))) {
        return { ok: false, code: 'not_found', message: '目标位置的前置行不存在。' };
      }
      const order = ensureManualOrder();
      const remaining = order.filter(id => !movingSet.has(id));
      const movingIds = request.rows.map(r => r.rowId);
      if (request.afterRowId === null) {
        remaining.unshift(...movingIds);
      } else {
        const afterIdx = remaining.indexOf(request.afterRowId);
        if (afterIdx < 0) {
          return { ok: false, code: 'not_found', message: '目标位置的前置行不存在。' };
        }
        remaining.splice(afterIdx + 1, 0, ...movingIds);
      }
      manualOrder = remaining;
      const receipts: { readonly rowId: string; readonly version: number }[] = [];
      for (const target of request.rows) {
        const nextVersion = versionForRowId(target.rowId) + 1;
        const existing = recordById.get(target.rowId);
        recordById.set(target.rowId, {
          version: nextVersion,
          cells: existing?.cells ?? new Map<string, SampleValue>(),
        });
        receipts.push({ rowId: target.rowId, version: nextVersion });
      }
      invalidateOrder();
      for (const item of receipts) emitChange(item.rowId, item.version);
      return { ok: true, result: receipts };
    },

    async moveRow(request) {
      const batch = await operations.moveRows!({
        containerId: request.containerId,
        rows: [{ rowId: request.rowId, expectedVersion: request.expectedVersion }],
        afterRowId: request.afterRowId,
      });
      if (!batch.ok) return batch;
      return { ok: true, result: batch.result[0] };
    },

    async moveBoardCard(request) {
      if (
        request.containerId !== containerId ||
        !rowExists(request.rowId) ||
        !columnIndex.has(request.columnId)
      ) {
        return { ok: false, code: 'not_found', message: '找不到目标卡片。' };
      }
      const currentVersion = versionForRowId(request.rowId);
      if (request.expectedVersion !== currentVersion) {
        const currentValue = valueForRowId(request.rowId, requireColumn(request.columnId));
        if (request.expectedValue === undefined || currentValue !== request.expectedValue) {
          return { ok: false, code: 'version_conflict', message: '行版本已变化，请重新读取。' };
        }
      }
      if (!isSampleValue(request.value)) {
        return { ok: false, code: 'invalid_value', message: '合成数据只接受文字、数字或空值。' };
      }
      const order = ensureManualOrder();
      const remaining = order.filter(id => id !== request.rowId);
      let insertAt = 0;
      if (request.afterRowId !== null) {
        const afterIdx = remaining.indexOf(request.afterRowId);
        if (afterIdx < 0) {
          return { ok: false, code: 'not_found', message: '目标位置的前置行不存在。' };
        }
        insertAt = afterIdx + 1;
      }
      remaining.splice(insertAt, 0, request.rowId);
      manualOrder = remaining;
      const nextVersion = currentVersion + 1;
      const existing = recordById.get(request.rowId);
      const cells = existing?.cells ?? new Map<string, SampleValue>();
      cells.set(request.columnId, request.value);
      recordById.set(request.rowId, { version: nextVersion, cells });
      invalidateOrder();
      emitChange(request.rowId, nextVersion);
      return { ok: true, result: { rowId: request.rowId, version: nextVersion } };
    },

    async saveViewStatistics(request) {
      if (request.containerId !== containerId) {
        return { ok: false, code: 'not_found', message: '找不到目标数据容器。' };
      }
      if (request.expectedLayoutRevision !== layoutRevision) {
        return { ok: false, code: 'version_conflict', message: '视图版本已变化，请刷新后再试。' };
      }
      layoutRevision += 1;
      return {
        ok: true,
        result: { viewId: request.viewId ?? 'v_sample', revision: layoutRevision },
      };
    },

    async setColumnValues(request) {
      if (request.containerId !== containerId || !columnIndex.has(request.columnId)) {
        return { ok: false, code: 'not_found', message: '找不到目标数据容器或列。' };
      }
      if (request.rows.length === 0 || request.rows.length > DEFAULT_MAX_PASTE_ROWS) {
        return { ok: false, code: 'invalid_batch_size', message: '单次批量修改限于 1 至 500 行。' };
      }
      if (!isSampleValue(request.value)) {
        return { ok: false, code: 'invalid_value', message: '合成数据只接受文字、数字或空值。' };
      }
      const seen = new Set<string>();
      for (const target of request.rows) {
        if (seen.has(target.rowId)) {
          return { ok: false, code: 'duplicate_row', message: '批量改值不能重复指定同一行。' };
        }
        seen.add(target.rowId);
        if (!rowExists(target.rowId)) {
          return { ok: false, code: 'not_found', message: '找不到目标行。', rowId: target.rowId };
        }
        if (target.expectedVersion !== versionForRowId(target.rowId)) {
          return {
            ok: false,
            code: 'version_conflict',
            message: '行版本已变化，整批未写入。',
            rowId: target.rowId,
          };
        }
      }
      const receipts: { readonly rowId: string; readonly version: number }[] = [];
      for (const target of request.rows) {
        const nextVersion = versionForRowId(target.rowId) + 1;
        const existing = recordById.get(target.rowId);
        const cells = existing?.cells ?? new Map<string, SampleValue>();
        cells.set(request.columnId, request.value);
        recordById.set(target.rowId, { version: nextVersion, cells });
        receipts.push({ rowId: target.rowId, version: nextVersion });
      }
      invalidateOrder();
      for (const item of receipts) emitChange(item.rowId, item.version);
      return { ok: true, result: receipts };
    },
  };

  const columnOperations = createDevColumnOperations({
    containerId,
    initialRows,
    columnIds,
    columnIndex,
    stalePreviewOnce: options.stalePreviewOnce,
    getLayoutRevision: () => layoutRevision,
    bumpLayoutRevision: () => {
      layoutRevision += 1;
      return layoutRevision;
    },
    sampleValueForColumn: columnId => String(valueForRowId('r0', requireColumn(columnId)) ?? ''),
    onColumnChange: options.onColumnChange,
  });

  const source: BaseRowWindowSource = {
    layoutTarget: { viewId, expectedLayoutRevision: layoutRevision },
    operations,
    columnOperations,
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
    async statistics(query) {
      if (options.delayMs > 0) await sleep(options.delayMs);
      const orderedIds = resolveQueryOrder(query);
      const count = orderedIds ? orderedIds.length : initialRows;
      const statsByCol: Record<string, BaseColumnStatistics> = {};
      for (let c = 0; c < columnIds.length; c += 1) {
        const colId = columnIds[c];
        let filled = 0;
        let sum = 0;
        let min = Infinity;
        let max = -Infinity;
        let numericCount = 0;
        for (let i = 0; i < count; i += 1) {
          const val = orderedIds
            ? valueForRowId(orderedIds[i], c)
            : valueForSynthetic(i, `r${i}`, c);
          if (val !== null && val !== undefined && val !== '') {
            filled += 1;
            if (typeof val === 'number') {
              sum += val;
              if (val < min) min = val;
              if (val > max) max = val;
              numericCount += 1;
            }
          }
        }
        statsByCol[colId] = {
          filled,
          unfilled: count - filled,
          ...(c === 1
            ? {
                numeric: {
                  sum,
                  average: numericCount > 0 ? sum / numericCount : null,
                  min: numericCount > 0 ? min : null,
                  max: numericCount > 0 ? max : null,
                },
              }
            : {}),
        };
      }
      return { count, columns: statsByCol };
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
    async writeCell({ containerId: id, rowId, columnId, expectedVersion, value, expectedValue }) {
      if (id !== containerId || !rowExists(rowId) || !columnIndex.has(columnId)) {
        return { ok: false, code: 'not_found', message: '找不到目标单元格。' };
      }
      const currentVersion = versionForRowId(rowId);
      if (
        expectedVersion !== currentVersion &&
        valueForRowId(rowId, requireColumn(columnId)) !== expectedValue
      ) {
        return { ok: false, code: 'version_conflict', message: '行版本已变化，请重新读取。' };
      }
      if (!isSampleValue(value)) {
        return { ok: false, code: 'invalid_value', message: '合成数据只接受文字、数字或空值。' };
      }
      const version = currentVersion + 1;
      const existing = recordById.get(rowId);
      const cells = existing?.cells ?? new Map<string, SampleValue>();
      cells.set(columnId, value);
      recordById.set(rowId, { version, cells });
      invalidateOrder();
      emitChange(rowId, version);
      return { ok: true, result: { rowId, columnId, version } };
    },
  };

  return { containerId, columnIds, source };
}

export function applyDevVisibleColumns(
  allColumns: readonly BaseGridColumn[],
  visibleColumns: BaseView['visibleColumns']
): {
  readonly visible: readonly BaseGridColumn[];
  readonly hidden: readonly BaseGridColumn[];
} {
  const byId = new Map(allColumns.map(col => [col.id, col]));
  const visible: BaseGridColumn[] = [];
  const seen = new Set<string>();
  for (const entry of visibleColumns) {
    const col = byId.get(entry.columnId);
    if (!col) continue;
    seen.add(entry.columnId);
    visible.push(entry.width !== undefined ? { ...col, width: entry.width } : col);
  }
  const hidden = allColumns.filter(col => !seen.has(col.id));
  return { visible, hidden };
}

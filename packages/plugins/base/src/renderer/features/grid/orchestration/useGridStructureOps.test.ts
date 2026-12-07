import type { BaseRowWindowSource, BaseSort, BaseWindowRow } from '@plugin/base/shared';
import { computed, effectScope, ref, shallowRef } from 'vue';
import { describe, expect, it } from 'vitest';
import type {
  BaseGridMutationPort,
  GridColumnHideRequest,
  GridColumnReorderRequest,
  GridColumnResizeRequest,
  GridDeleteRowsRequest,
  GridInsertRowRequest,
  GridReorderRowsRequest,
} from '../definitions/gridMutationPort';
import type { BaseGridColumn } from '../definitions/gridTypes';
import { DEFAULT_GRID_CELL_EDITOR_REGISTRY } from '../functions/cellEditors';
import type { GridCellAddress, GridNormalizedBounds } from '../functions/gridSelection';
import { useGridStructureOps } from './useGridStructureOps';

describe('useGridStructureOps', () => {
  const columns: readonly BaseGridColumn[] = [
    { id: 'c0', label: '标题', type: 'text', width: 180 },
    { id: 'c1', label: '金额', type: 'number', width: 120 },
    { id: 'c2', label: '备注', type: 'text', width: 140 },
  ];

  function createHarness(initialSorts: readonly BaseSort[] = []) {
    const rows: BaseWindowRow[] = [
      { rowId: 'r0', version: 1, cells: { c0: '海岳', c1: 100, c2: '第一行' } },
      { rowId: 'r1', version: 1, cells: { c0: '明川', c1: 200, c2: '第二行很长的备注文字示例' } },
      { rowId: 'r2', version: 1, cells: { c0: '远山', c1: 300, c2: '第三行' } },
    ];
    const calls = {
      resized: [] as GridColumnResizeRequest[],
      reorderedCols: [] as GridColumnReorderRequest[],
      hiddenCols: [] as GridColumnHideRequest[],
      insertedRows: [] as GridInsertRowRequest[],
      deletedRows: [] as GridDeleteRowsRequest[],
      reorderedRows: [] as GridReorderRowsRequest[],
      refreshed: 0,
      focusedIds: [] as string[],
    };

    const source: BaseRowWindowSource = {
      async readWindow(req) {
        const start = req.window.kind === 'range' ? req.window.start : 0;
        return { start, rows: rows.slice(start, start + req.window.limit), nextCursor: null };
      },
      async count() {
        return rows.length;
      },
      async locate(_query, rowId) {
        const idx = rows.findIndex(r => r.rowId === rowId);
        return idx < 0 ? null : idx;
      },
      subscribe() {
        return () => {};
      },
      async writeCell() {
        return { ok: false, code: 'invalid_value', message: 'unused' };
      },
    };

    const mutationPort: BaseGridMutationPort = {
      async resizeColumn(req) {
        calls.resized.push(req);
        return { ok: true };
      },
      async reorderColumns(req) {
        calls.reorderedCols.push(req);
        return { ok: true };
      },
      async hideColumn(req) {
        calls.hiddenCols.push(req);
        return { ok: true };
      },
      async insertRowBelow(req) {
        calls.insertedRows.push(req);
        return { ok: true, data: { rowId: 'r_new_1' } };
      },
      async deleteRows(req) {
        calls.deletedRows.push(req);
        return { ok: true, data: { deletedCount: req.rowIds.length } };
      },
      async reorderRows(req) {
        calls.reorderedRows.push(req);
        return { ok: true };
      },
    };

    const sortsRef = ref<readonly BaseSort[]>(initialSorts);
    const scope = effectScope();
    const ops = scope.run(() =>
      useGridStructureOps({
        source: ref(source),
        containerId: ref('sample'),
        filter: ref(undefined),
        sorts: sortsRef,
        rowCount: ref(rows.length),
        resolvedColumns: computed(() => columns),
        allColumnIds: computed(() => columns.map(c => c.id)),
        editorRegistry: ref(DEFAULT_GRID_CELL_EDITOR_REGISTRY),
        mutationPort: shallowRef<BaseGridMutationPort | undefined>(mutationPort),
        selectionBounds: computed<GridNormalizedBounds>(() => ({
          startRow: 0,
          endRow: 1,
          startCol: 0,
          endCol: 0,
          rowCount: 2,
          colCount: 1,
          anchorRowId: 'r0',
          anchorColumnId: 'c0',
          focusRowId: 'r1',
          focusColumnId: 'c0',
        })),
        activeCell: computed<GridCellAddress>(() => ({
          rowId: 'r1',
          columnId: 'c0',
          rowIndex: 1,
          columnIndex: 0,
        })),
        getCachedRow: idx => rows[idx],
        getLoadedRowRange: () => ({ first: 0, last: rows.length - 1 }),
        refreshWindow: () => {
          calls.refreshed += 1;
        },
        focusRowById: async rowId => {
          calls.focusedIds.push(rowId);
        },
      })
    );
    if (!ops) throw new Error('expected ops');
    return { ops, calls, sortsRef, stop: () => scope.stop() };
  }

  it('delegates column resize, auto-fit, reorder, and hide through narrow mutation port', async () => {
    const h = createHarness();

    expect(await h.ops.commitColumnWidth('c1', 40)).toBe(true);
    expect(h.calls.resized[0]).toEqual({ containerId: 'sample', columnId: 'c1', width: 64 });

    expect(await h.ops.autoFitColumnWidth('c2')).toBe(true);
    expect(h.calls.resized[1].width).toBeGreaterThan(100);

    expect(await h.ops.reorderColumns('c2', 'c1', 'before')).toBe(true);
    expect(h.calls.reorderedCols[0]).toEqual({
      containerId: 'sample',
      orderedColumnIds: ['c0', 'c2', 'c1'],
    });

    // 标题列不可隐藏
    expect(await h.ops.hideColumn('c0')).toBe(false);
    expect(h.ops.noticeMessage.value).toContain('标题列');
    expect(await h.ops.hideColumn('c2')).toBe(true);
    expect(h.calls.hiddenCols[0]).toEqual({ containerId: 'sample', columnId: 'c2' });
    h.stop();
  });

  it('inserts row below active, deletes selected rows, and blocks manual drag reorder when sorted', async () => {
    const h = createHarness();

    expect(await h.ops.insertRowBelowActive()).toBe('r_new_1');
    expect(h.calls.insertedRows[0]).toEqual({ containerId: 'sample', afterRowId: 'r1' });
    expect(h.calls.focusedIds).toEqual(['r_new_1']);

    expect(await h.ops.deleteSelectedRows()).toBe(2);
    expect(h.calls.deletedRows[0]).toEqual({ containerId: 'sample', rowIds: ['r0', 'r1'] });

    // 未排序时允许拖动选中的 [r0, r1] 到 r2 之后
    expect(await h.ops.reorderRowsByIndices(0, 2, 'after')).toBe(true);
    expect(h.calls.reorderedRows[0]).toEqual({
      containerId: 'sample',
      rowIds: ['r0', 'r1'],
      afterRowId: 'r2',
      beforeRowId: null,
    });

    // 启用排序后禁止拖动，并写明原因，不调用 reorderRows 端口
    h.sortsRef.value = [{ columnId: 'c1', direction: 'asc' }];
    expect(await h.ops.reorderRowsByIndices(0, 2, 'after')).toBe(false);
    expect(h.ops.noticeMessage.value).toContain('排序');
    expect(h.calls.reorderedRows).toHaveLength(1);
    h.stop();
  });
});

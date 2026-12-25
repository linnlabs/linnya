import type {
  BaseGridOperations,
  BaseRowWindowSource,
  BaseSort,
  BaseView,
  BaseWindowRow,
} from '@plugin/base/shared';
import { computed, effectScope, ref } from 'vue';
import { describe, expect, it } from 'vitest';
import type { BaseGridColumn, BaseGridTableSource } from '../definitions/gridTypes';
import { DEFAULT_GRID_CELL_EDITOR_REGISTRY } from '../functions/cellEditors';
import type { GridCellAddress, GridNormalizedBounds } from '../functions/gridSelection';
import { useGridStructureOps } from './useGridStructureOps';

describe('useGridStructureOps', () => {
  const columns: readonly BaseGridColumn[] = [
    { id: 'c0', label: '标题', type: 'text', width: 180, storedWidth: 180 },
    { id: 'c1', label: '金额', type: 'number', width: 120, storedWidth: 120 },
    // 没调过宽：140 是按类型推导的默认宽，不在视图里。
    { id: 'c2', label: '备注', type: 'text', width: 140 },
  ];

  function createHarness(initialSorts: readonly BaseSort[] = []) {
    const rows: BaseWindowRow[] = [
      { rowId: 'r0', version: 1, cells: { c0: '海岳', c1: 100, c2: '第一行' } },
      { rowId: 'r1', version: 2, cells: { c0: '明川', c1: 200, c2: '第二行很长的备注文字示例' } },
      { rowId: 'r2', version: 3, cells: { c0: '远山', c1: 300, c2: '第三行' } },
    ];
    let layoutRevision = 5;
    const calls = {
      savedColumns: [] as Array<{
        readonly viewId: string | null;
        readonly expectedLayoutRevision: number;
        readonly visibleColumns: BaseView['visibleColumns'];
      }>,
      addedRows: [] as Array<{ readonly containerId: string; readonly afterRowId: string | null }>,
      deletedRowBatches: [] as Array<readonly { readonly rowId: string; readonly expectedVersion: number }[]>,
      restoredRowBatches: [] as Array<
        readonly { readonly rowId: string; readonly expectedVersion: number }[]
      >,
      restoredRows: [] as Array<{ readonly rowId: string; readonly expectedVersion: number }>,
      movedRowBatches: [] as Array<{
        readonly rows: readonly { readonly rowId: string; readonly expectedVersion: number }[];
        readonly afterRowId: string | null;
      }>,
      singleDeleteCalls: 0,
      singleRestoreCalls: 0,
      singleMoveCalls: 0,
      refreshed: 0,
      focusedIds: [] as string[],
      nextRestoreFailure: null as null | { readonly code: string; readonly message: string },
    };

    const operations: BaseGridOperations = {
      async saveViewColumns(req) {
        calls.savedColumns.push({
          viewId: req.viewId,
          expectedLayoutRevision: req.expectedLayoutRevision,
          visibleColumns: req.visibleColumns,
        });
        layoutRevision += 1;
        return { ok: true, result: { viewId: req.viewId ?? 'v1', revision: layoutRevision } };
      },
      async addRow(req) {
        calls.addedRows.push({ containerId: req.containerId, afterRowId: req.afterRowId });
        return { ok: true, result: { rowId: 'r_new_1', version: 1 } };
      },
      async deleteRows(req) {
        calls.deletedRowBatches.push(req.rows);
        return {
          ok: true,
          result: req.rows.map(r => ({ rowId: r.rowId, version: r.expectedVersion + 1 })),
        };
      },
      async deleteRow(req) {
        calls.singleDeleteCalls += 1;
        return { ok: true, result: { rowId: req.rowId, version: req.expectedVersion + 1 } };
      },
      async restoreRows(req) {
        calls.restoredRowBatches.push(req.rows);
        if (calls.nextRestoreFailure) {
          const failure = calls.nextRestoreFailure;
          calls.nextRestoreFailure = null;
          return { ok: false, code: failure.code, message: failure.message };
        }
        return {
          ok: true,
          result: req.rows.map(r => ({ rowId: r.rowId, version: r.expectedVersion + 1 })),
        };
      },
      async restoreRow(req) {
        calls.singleRestoreCalls += 1;
        calls.restoredRows.push({ rowId: req.rowId, expectedVersion: req.expectedVersion });
        return { ok: true, result: { rowId: req.rowId, version: req.expectedVersion + 1 } };
      },
      async moveRows(req) {
        calls.movedRowBatches.push({ rows: req.rows, afterRowId: req.afterRowId });
        return {
          ok: true,
          result: req.rows.map(r => ({ rowId: r.rowId, version: r.expectedVersion + 1 })),
        };
      },
      async moveRow(req) {
        calls.singleMoveCalls += 1;
        return { ok: true, result: { rowId: req.rowId, version: req.expectedVersion + 1 } };
      },
      async writeCells() {
        return { ok: true, result: [] };
      },
    };

    const source: BaseRowWindowSource = {
      operations,
      layoutTarget: { viewId: 'v1', expectedLayoutRevision: layoutRevision },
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

    const sourceRef = ref(source);
    const containerIdRef = ref('sample');
    const filterRef = ref<BaseView['filter'] | undefined>(undefined);
    const sortsRef = ref<readonly BaseSort[]>(initialSorts);
    const hiddenColumnsRef = computed<readonly BaseGridColumn[]>(() => [
      { id: 'c3', label: '隐藏列', type: 'text', width: 120 },
    ]);
    const tableRef = computed<BaseGridTableSource>(() => ({
      source: sourceRef.value,
      containerId: containerIdRef.value,
      columnIds: columns.map(column => column.id),
      filter: filterRef.value,
      sorts: sortsRef.value,
      hiddenColumns: hiddenColumnsRef.value,
    }));
    const scope = effectScope();
    const ops = scope.run(() =>
      useGridStructureOps({
        table: tableRef,
        source: sourceRef,
        containerId: containerIdRef,
        filter: filterRef,
        sorts: sortsRef,
        rowCount: ref(rows.length),
        resolvedColumns: computed(() => columns),
        allColumnIds: computed(() => columns.map(c => c.id)),
        hiddenColumns: hiddenColumnsRef,
        editorRegistry: ref(DEFAULT_GRID_CELL_EDITOR_REGISTRY),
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
        focusContent: () => {},
        focusRowById: async rowId => {
          calls.focusedIds.push(rowId);
        },
      })
    );
    if (!ops) throw new Error('expected ops');
    return { ops, calls, sortsRef, stop: () => scope.stop() };
  }

  it('saves column width, auto-fit, reorder, hide, and restore via source.operations.saveViewColumns with advancing layout revisions', async () => {
    const h = createHarness();

    expect(await h.ops.commitColumnWidth('c1', 40)).toBe(true);
    expect(h.calls.savedColumns[0]).toEqual({
      viewId: 'v1',
      expectedLayoutRevision: 5,
      visibleColumns: [
        { columnId: 'c0', width: 180 },
        { columnId: 'c1', width: 64 },
        // 调别的列时不把推导出的默认宽写进视图，这一列以后仍跟着类型和格式变。
        { columnId: 'c2' },
      ],
    });

    // 连续保存自动推进修订号到 6
    expect(await h.ops.autoFitColumnWidth('c2')).toBe(true);
    expect(h.calls.savedColumns[1].expectedLayoutRevision).toBe(6);
    expect(h.calls.savedColumns[1].visibleColumns[2].width).toBeGreaterThan(100);

    expect(await h.ops.reorderColumns('c2', 'c1', 'before')).toBe(true);
    expect(h.calls.savedColumns[2].expectedLayoutRevision).toBe(7);
    expect(h.calls.savedColumns[2].visibleColumns.map(c => c.columnId)).toEqual(['c0', 'c2', 'c1']);

    // 标题列不可隐藏；非标题列通过 saveViewColumns 提交剩余列
    expect(await h.ops.hideColumn('c0')).toBe(false);
    expect(h.ops.noticeMessage.value).toContain('标题列');
    expect(await h.ops.hideColumn('c2')).toBe(true);
    expect(h.calls.savedColumns[3].visibleColumns.map(c => c.columnId)).toEqual(['c0', 'c1']);
    expect(h.calls.savedColumns[3].visibleColumns[1]).toEqual({ columnId: 'c1', width: 120 });

    // 恢复隐藏列
    expect(await h.ops.restoreHiddenColumn('c3')).toBe(true);
    expect(h.calls.savedColumns[4].visibleColumns.map(c => c.columnId)).toEqual([
      'c0',
      'c1',
      'c2',
      'c3',
    ]);
    expect(h.calls.savedColumns[4].visibleColumns[3]).toEqual({ columnId: 'c3' });
    h.stop();
  });

  it('adds, atomically deletes/restores, and atomically reorders multi-row selections while blocking drag when sorted', async () => {
    const h = createHarness();

    expect(await h.ops.insertRowBelowActive()).toBe('r_new_1');
    expect(h.calls.addedRows[0]).toEqual({ containerId: 'sample', afterRowId: 'r1' });
    expect(h.calls.focusedIds).toEqual(['r_new_1']);

    // 多行删除只发一次原子 deleteRows，绝不前端循环调用 deleteRow，且留下可恢复批次。
    expect(await h.ops.deleteSelectedRows()).toBe(2);
    expect(h.calls.singleDeleteCalls).toBe(0);
    expect(h.calls.deletedRowBatches).toEqual([
      [
        { rowId: 'r0', expectedVersion: 1 },
        { rowId: 'r1', expectedVersion: 2 },
      ],
    ]);
    expect(h.ops.pendingRowRestore.value).toEqual({
      rows: [
        { rowId: 'r0', version: 2 },
        { rowId: 'r1', version: 3 },
      ],
    });

    // 点击恢复只发一次原子 restoreRows，绝不前端循环调用 restoreRow，并定位回首条恢复行。
    expect(await h.ops.restoreLastDeletedRows()).toBe(2);
    expect(h.calls.singleRestoreCalls).toBe(0);
    expect(h.calls.restoredRowBatches).toEqual([
      [
        { rowId: 'r0', expectedVersion: 2 },
        { rowId: 'r1', expectedVersion: 3 },
      ],
    ]);
    expect(h.ops.pendingRowRestore.value).toBeNull();
    expect(h.calls.focusedIds).toEqual(['r_new_1', 'r0']);

    // 批量恢复冲突时整批不恢复并给出冲突提示
    expect(await h.ops.deleteSelectedRows()).toBe(2);
    h.calls.nextRestoreFailure = { code: 'version_conflict', message: '版本冲突' };
    expect(await h.ops.restoreLastDeletedRows()).toBe(0);
    expect(h.ops.pendingRowRestore.value).toBeNull();
    expect(h.ops.noticeMessage.value).toContain('2 条记录均未恢复');

    // 未排序时只发一次原子 moveRows 把 [r0, r1] 移到 r2 之后，绝不前端循环调用 moveRow。
    expect(await h.ops.reorderRowsByIndices(0, 2, 'after')).toBe(true);
    expect(h.calls.singleMoveCalls).toBe(0);
    expect(h.calls.movedRowBatches).toEqual([
      {
        rows: [
          { rowId: 'r0', expectedVersion: 1 },
          { rowId: 'r1', expectedVersion: 2 },
        ],
        afterRowId: 'r2',
      },
    ]);

    // 启用排序后禁止拖动，并写明原因，不调用 moveRows
    h.sortsRef.value = [{ columnId: 'c1', direction: 'asc' }];
    expect(await h.ops.reorderRowsByIndices(0, 2, 'after')).toBe(false);
    expect(h.ops.noticeMessage.value).toContain('排序');
    expect(h.calls.movedRowBatches).toHaveLength(1);
    h.stop();
  });

  it('rejects multi-row delete and reorder instead of looping when atomic batch ports are absent', async () => {
    let singleDeleteCalled = 0;
    let singleMoveCalled = 0;
    const rows: BaseWindowRow[] = [
      { rowId: 'r0', version: 1, cells: { c0: 'A' } },
      { rowId: 'r1', version: 1, cells: { c0: 'B' } },
      { rowId: 'r2', version: 1, cells: { c0: 'C' } },
    ];
    const source: BaseRowWindowSource = {
      operations: {
        addRow: async () => ({ ok: false, code: 'unsupported', message: 'unused' }),
        deleteRow: async () => {
          singleDeleteCalled += 1;
          return { ok: true, result: { rowId: 'r0', version: 2 } };
        },
        moveRow: async () => {
          singleMoveCalled += 1;
          return { ok: true, result: { rowId: 'r0', version: 2 } };
        },
        writeCells: async () => ({ ok: true, result: [] }),
        saveViewColumns: async () => ({ ok: true, result: { viewId: 'v1', revision: 2 } }),
      },
      async readWindow() {
        return { start: 0, rows, nextCursor: null };
      },
      async count() {
        return rows.length;
      },
      async locate() {
        return 0;
      },
      subscribe() {
        return () => {};
      },
      async writeCell() {
        return { ok: false, code: 'invalid_value', message: 'unused' };
      },
    };
    const tableRef = computed<BaseGridTableSource>(() => ({
      source,
      containerId: 'sample',
      columnIds: columns.map(column => column.id),
      sorts: [],
    }));
    const scope = effectScope();
    const ops = scope.run(() =>
      useGridStructureOps({
        table: tableRef,
        source: ref(source),
        containerId: ref('sample'),
        filter: ref(undefined),
        sorts: ref([]),
        rowCount: ref(3),
        resolvedColumns: computed(() => columns),
        allColumnIds: computed(() => columns.map(c => c.id)),
        editorRegistry: ref(DEFAULT_GRID_CELL_EDITOR_REGISTRY),
        selectionBounds: computed(() => ({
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
        activeCell: computed(() => ({
          rowId: 'r0',
          columnId: 'c0',
          rowIndex: 0,
          columnIndex: 0,
        })),
        getCachedRow: idx => rows[idx],
        getLoadedRowRange: () => ({ first: 0, last: 2 }),
        refreshWindow: () => {},
        focusContent: () => {},
        focusRowById: async () => {},
      })
    );
    if (!ops) throw new Error('expected ops');

    expect(await ops.deleteSelectedRows()).toBe(0);
    expect(singleDeleteCalled).toBe(0);
    expect(ops.noticeMessage.value).toContain('不支持批量将记录移入回收站');

    expect(await ops.reorderRowsByIndices(0, 2, 'after')).toBe(false);
    expect(singleMoveCalled).toBe(0);
    expect(ops.noticeMessage.value).toContain('不支持同时拖动多条记录');
    scope.stop();
  });

  it('筛选视图里拖动记录，撤销位置记的是整张表里的前一行，不是筛选结果里的', async () => {
    const all = ['隐藏甲', '可见乙', '隐藏丙', '可见丁'].map(
      (title, index): BaseWindowRow => ({ rowId: `r${index}`, version: 1, cells: { c0: title } })
    );
    const filter: BaseView['filter'] = {
      match: 'all',
      conditions: [{ field: 'c0', op: 'contains', value: '可见' }],
    };
    const rowsFor = (active: BaseView['filter'] | undefined) =>
      active ? all.filter(row => String(row.cells.c0).includes('可见')) : all;
    const visible = rowsFor(filter);
    const moved: Array<{ readonly previousAfterRowId: string | null; readonly nextAfterRowId: string | null }> = [];
    const source: BaseRowWindowSource = {
      operations: {
        addRow: async () => ({ ok: false, code: 'unsupported', message: 'unused' }),
        deleteRow: async () => ({ ok: false, code: 'unsupported', message: 'unused' }),
        moveRow: async req => ({ ok: true, result: { rowId: req.rowId, version: req.expectedVersion + 1 } }),
        writeCells: async () => ({ ok: true, result: [] }),
        saveViewColumns: async () => ({ ok: true, result: { viewId: 'v1', revision: 2 } }),
      },
      async readWindow(query) {
        const start = query.window.kind === 'range' ? query.window.start : 0;
        return {
          start,
          rows: rowsFor(query.filter).slice(start, start + query.window.limit),
          nextCursor: null,
        };
      },
      count: async query => rowsFor(query.filter).length,
      async locate(query, rowId) {
        const index = rowsFor(query.filter).findIndex(row => row.rowId === rowId);
        return index < 0 ? null : index;
      },
      subscribe: () => () => {},
      writeCell: async () => ({ ok: false, code: 'invalid_value', message: 'unused' }),
    };
    const scope = effectScope();
    const ops = scope.run(() =>
      useGridStructureOps({
        table: computed<BaseGridTableSource>(() => ({
          source, containerId: 'sample', columnIds: ['c0'], filter, sorts: [],
        })),
        source: ref(source),
        containerId: ref('sample'),
        filter: ref(filter),
        sorts: ref([]),
        rowCount: ref(visible.length),
        resolvedColumns: computed(() => columns),
        allColumnIds: computed(() => ['c0']),
        editorRegistry: ref(DEFAULT_GRID_CELL_EDITOR_REGISTRY),
        selectionBounds: computed(() => null),
        activeCell: computed(() => null),
        getCachedRow: index => visible[index],
        getLoadedRowRange: () => ({ first: 0, last: visible.length - 1 }),
        refreshWindow: () => {},
        focusContent: () => {},
        focusRowById: async () => {},
        onRowsMoved: payload => moved.push(payload),
      })
    );
    if (!ops) throw new Error('expected ops');

    // 第一条可见记录在整张表里排第二：撤销要回到“隐藏甲”后面，而不是表的最前面。
    expect(await ops.reorderRowsByIndices(0, 1, 'after')).toBe(true);
    expect(moved[moved.length - 1]).toMatchObject({ previousAfterRowId: 'r0', nextAfterRowId: 'r3' });
    expect(await ops.reorderRowsByIndices(1, 0, 'before')).toBe(true);
    expect(moved[moved.length - 1]).toMatchObject({ previousAfterRowId: 'r2', nextAfterRowId: null });
    scope.stop();
  });
});

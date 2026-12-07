import type { JsonValue } from '@app/schemas';
import type { BaseRowWindowSource, BaseSort, BaseView, BaseWindowRow } from '@plugin/base/shared';
import { computed, effectScope, ref, shallowRef } from 'vue';
import { describe, expect, it } from 'vitest';
import type { BaseGridMutationPort, GridBatchWriteRequest } from '../definitions/gridMutationPort';
import type { BaseGridColumn } from '../definitions/gridTypes';
import { DEFAULT_GRID_CELL_EDITOR_REGISTRY } from '../functions/cellEditors';
import type { GridCellAddress, GridNormalizedBounds } from '../functions/gridSelection';
import { useGridPasteAndFill } from './useGridPasteAndFill';

function createVisibleViewHarness() {
  // 底层 4 行，其中 r1 与 r3 被筛选掉，且视图按 c1 降序排成 [r2, r0]。
  const store = new Map<string, { version: number; cells: Record<string, JsonValue> }>([
    ['r0', { version: 1, cells: { c0: '海岳', c1: 100, c2: '备注A' } }],
    ['r1', { version: 1, cells: { c0: '已筛除行', c1: 150, c2: '不应被改' } }],
    ['r2', { version: 3, cells: { c0: '明川', c1: 200, c2: '备注B' } }],
    ['r3', { version: 1, cells: { c0: '另一筛除行', c1: 50, c2: '保持原样' } }],
  ]);
  const visibleOrder = ['r2', 'r0'];
  const batchRequests: GridBatchWriteRequest[] = [];

  const source: BaseRowWindowSource = {
    async readWindow(request) {
      const start = request.window.kind === 'range' ? request.window.start : 0;
      const slice = visibleOrder.slice(start, start + request.window.limit);
      const rows: BaseWindowRow[] = slice.map(rowId => {
        const entry = store.get(rowId)!;
        return { rowId, version: entry.version, cells: { ...entry.cells } };
      });
      return { start, rows, nextCursor: null };
    },
    async count() {
      return visibleOrder.length;
    },
    async locate(_query, rowId) {
      const idx = visibleOrder.indexOf(rowId);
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
    async writeCellBatch(request) {
      batchRequests.push(request);
      // 模拟原子校验：如果遇到版本过期则整批拒绝并逐格回报。
      const issues = [];
      for (const change of request.changes) {
        const entry = store.get(change.rowId);
        if (!entry) {
          issues.push({
            rowIndex: change.rowIndex,
            rowId: change.rowId,
            columnId: change.columnId,
            code: 'not_found' as const,
            message: '目标行不存在',
          });
        } else if (entry.version !== change.expectedVersion) {
          issues.push({
            rowIndex: change.rowIndex,
            rowId: change.rowId,
            columnId: change.columnId,
            code: 'version_conflict' as const,
            message: '版本冲突',
          });
        }
      }
      if (issues.length > 0) {
        return { ok: false, message: '整批未写入：发现版本冲突', issues };
      }
      const nextVersionByRow = new Map<string, number>();
      for (const change of request.changes) {
        const entry = store.get(change.rowId)!;
        const nextVersion = nextVersionByRow.get(change.rowId) ?? entry.version + 1;
        nextVersionByRow.set(change.rowId, nextVersion);
        entry.cells[change.columnId] = change.value;
      }
      for (const [rowId, version] of nextVersionByRow) {
        store.get(rowId)!.version = version;
      }
      return {
        ok: true,
        receipts: request.changes.map(change => ({
          rowId: change.rowId,
          columnId: change.columnId,
          version: nextVersionByRow.get(change.rowId)!,
        })),
      };
    },
  };

  return { store, source, mutationPort, batchRequests };
}

describe('useGridPasteAndFill', () => {
  const columns: readonly BaseGridColumn[] = [
    { id: 'c0', label: '标题', type: 'text', width: 160 },
    { id: 'c1', label: '金额', type: 'number', width: 120 },
    { id: 'c2', label: '备注', type: 'text', width: 160 },
  ];

  it('pastes onto visible filtered/sorted rows only and leaves filtered-out rows untouched', async () => {
    const harness = createVisibleViewHarness();
    const appliedWrites: Array<{ rowId: string; columnId: string; value: JsonValue; version: number }> = [];
    const selectedRanges: unknown[] = [];

    const scope = effectScope();
    const controller = scope.run(() =>
      useGridPasteAndFill({
        source: ref(harness.source),
        containerId: ref('t1'),
        filter: ref<BaseView['filter'] | undefined>(undefined),
        sorts: ref<readonly BaseSort[]>([{ columnId: 'c1', direction: 'desc' }]),
        rowCount: ref(2),
        resolvedColumns: computed(() => columns),
        columnIndexById: computed(() => new Map(columns.map((c, i) => [c.id, i]))),
        editorRegistry: ref(DEFAULT_GRID_CELL_EDITOR_REGISTRY),
        mutationPort: shallowRef<BaseGridMutationPort | undefined>(harness.mutationPort),
        selectionBounds: computed<GridNormalizedBounds>(() => ({
          startRow: 0,
          endRow: 0,
          startCol: 0,
          endCol: 0,
          rowCount: 1,
          colCount: 1,
          anchorRowId: 'r2',
          anchorColumnId: 'c0',
          focusRowId: 'r2',
          focusColumnId: 'c0',
        })),
        activeCell: computed<GridCellAddress>(() => ({
          rowId: 'r2',
          columnId: 'c0',
          rowIndex: 0,
          columnIndex: 0,
        })),
        getCachedRow: () => undefined,
        isRangeLoaded: () => false,
        applyConfirmedCellWrite: (rowId, columnId, value, version) => {
          appliedWrites.push({ rowId, columnId, value, version });
          return true;
        },
        selectRangeBounds: bounds => selectedRanges.push(bounds),
        revealCell: () => {},
      })
    );
    if (!controller) throw new Error('expected controller');

    const ok = await controller.pasteClipboardData({
      text: '明川新名\t210\n海岳新名\t110',
    });
    expect(ok).toBe(true);
    expect(harness.batchRequests).toHaveLength(1);
    expect(harness.batchRequests[0].origin).toBe('paste');
    // 顺序按可见行 [r2, r0] 落库；被筛选掉的 r1 与 r3 原封不动。
    expect(harness.store.get('r2')?.cells).toMatchObject({ c0: '明川新名', c1: 210 });
    expect(harness.store.get('r0')?.cells).toMatchObject({ c0: '海岳新名', c1: 110 });
    expect(harness.store.get('r1')?.cells).toEqual({ c0: '已筛除行', c1: 150, c2: '不应被改' });
    expect(harness.store.get('r3')?.cells).toEqual({ c0: '另一筛除行', c1: 50, c2: '保持原样' });
    expect(appliedWrites).toHaveLength(4);
    expect(selectedRanges).toEqual([{ startRow: 0, endRow: 1, startCol: 0, endCol: 1 }]);
    scope.stop();
  });

  it('aborts atomically on invalid cell and marks every failing cell without writing anything', async () => {
    const harness = createVisibleViewHarness();
    const revealed: Array<[number | null, number | null]> = [];

    const scope = effectScope();
    const controller = scope.run(() =>
      useGridPasteAndFill({
        source: ref(harness.source),
        containerId: ref('t1'),
        filter: ref(undefined),
        sorts: ref([]),
        rowCount: ref(2),
        resolvedColumns: computed(() => columns),
        columnIndexById: computed(() => new Map(columns.map((c, i) => [c.id, i]))),
        editorRegistry: ref(DEFAULT_GRID_CELL_EDITOR_REGISTRY),
        mutationPort: shallowRef<BaseGridMutationPort | undefined>(harness.mutationPort),
        selectionBounds: computed<GridNormalizedBounds>(() => ({
          startRow: 0,
          endRow: 0,
          startCol: 0,
          endCol: 0,
          rowCount: 1,
          colCount: 1,
          anchorRowId: 'r2',
          anchorColumnId: 'c0',
          focusRowId: 'r2',
          focusColumnId: 'c0',
        })),
        activeCell: computed<GridCellAddress>(() => ({
          rowId: 'r2',
          columnId: 'c0',
          rowIndex: 0,
          columnIndex: 0,
        })),
        getCachedRow: () => undefined,
        isRangeLoaded: () => false,
        applyConfirmedCellWrite: () => true,
        selectRangeBounds: () => {},
        revealCell: (r, c) => revealed.push([r, c]),
      })
    );
    if (!controller) throw new Error('expected controller');

    const ok = await controller.pasteClipboardData({
      text: '合法标题\t非法数字\n第二行\t99',
    });
    expect(ok).toBe(false);
    expect(harness.batchRequests).toHaveLength(0);
    expect(harness.store.get('r2')?.cells.c0).toBe('明川');
    expect(controller.getCellIssue(0, 'r2', 'c1')?.code).toBe('invalid_value');
    expect(controller.getCellIssue(0, 'r2', 'c0')).toBeNull();
    expect(revealed).toEqual([[0, 1]]);
    scope.stop();
  });

  it('fills downward and rightward through the same atomic batch port', async () => {
    const harness = createVisibleViewHarness();
    const scope = effectScope();
    const controller = scope.run(() =>
      useGridPasteAndFill({
        source: ref(harness.source),
        containerId: ref('t1'),
        filter: ref(undefined),
        sorts: ref([]),
        rowCount: ref(2),
        resolvedColumns: computed(() => columns),
        columnIndexById: computed(() => new Map(columns.map((c, i) => [c.id, i]))),
        editorRegistry: ref(DEFAULT_GRID_CELL_EDITOR_REGISTRY),
        mutationPort: shallowRef<BaseGridMutationPort | undefined>(harness.mutationPort),
        selectionBounds: computed<GridNormalizedBounds>(() => ({
          startRow: 0,
          endRow: 0,
          startCol: 0,
          endCol: 1,
          rowCount: 1,
          colCount: 2,
          anchorRowId: 'r2',
          anchorColumnId: 'c0',
          focusRowId: 'r2',
          focusColumnId: 'c1',
        })),
        activeCell: computed<GridCellAddress>(() => ({
          rowId: 'r2',
          columnId: 'c0',
          rowIndex: 0,
          columnIndex: 0,
        })),
        getCachedRow: () => undefined,
        isRangeLoaded: () => false,
        applyConfirmedCellWrite: () => true,
        selectRangeBounds: () => {},
        revealCell: () => {},
      })
    );
    if (!controller) throw new Error('expected controller');

    const filledDown = await controller.fillToCell(1, 1);
    expect(filledDown).toBe(true);
    expect(harness.batchRequests[0].origin).toBe('fill');
    expect(harness.store.get('r0')?.cells).toMatchObject({ c0: '明川', c1: 200 });
    scope.stop();
  });
});

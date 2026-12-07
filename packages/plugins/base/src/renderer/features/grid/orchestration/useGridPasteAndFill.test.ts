import type { JsonValue } from '@app/schemas';
import type {
  BaseGridCellInput,
  BaseGridOperations,
  BaseRowWindowSource,
  BaseSort,
  BaseView,
  BaseWindowRow,
} from '@plugin/base/shared';
import { computed, effectScope, ref } from 'vue';
import { describe, expect, it } from 'vitest';
import type { BaseGridColumn } from '../definitions/gridTypes';
import { DEFAULT_GRID_CELL_EDITOR_REGISTRY } from '../functions/cellEditors';
import type { GridClipboardPayload } from '../functions/gridClipboard';
import type { GridCellAddress, GridNormalizedBounds } from '../functions/gridSelection';
import { useGridCopyController } from './useGridCopyController';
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
  const writeRequests: Array<{ readonly containerId: string; readonly cells: readonly BaseGridCellInput[] }> = [];

  const operations: BaseGridOperations = {
    async addRow() {
      return { ok: false, code: 'unsupported', message: 'unused' };
    },
    async deleteRow() {
      return { ok: false, code: 'unsupported', message: 'unused' };
    },
    async moveRow() {
      return { ok: false, code: 'unsupported', message: 'unused' };
    },
    async saveViewColumns() {
      return { ok: false, code: 'unsupported', message: 'unused' };
    },
    async writeCells(request) {
      writeRequests.push(request);
      for (const change of request.cells) {
        const entry = store.get(change.rowId);
        if (!entry || entry.version !== change.expectedVersion) {
          const code = !entry ? 'not_found' : 'version_conflict';
          return {
            ok: false,
            code,
            message: '整批未写入：发现版本冲突',
            cells: request.cells.map(item => ({
              rowId: item.rowId,
              columnId: item.columnId,
              code:
                item.rowId === change.rowId && item.columnId === change.columnId
                  ? code
                  : 'rolled_back',
            })),
          };
        }
      }
      const nextVersionByRow = new Map<string, number>();
      for (const change of request.cells) {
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
        result: request.cells.map(change => ({
          rowId: change.rowId,
          columnId: change.columnId,
          version: nextVersionByRow.get(change.rowId)!,
          value: change.value,
        })),
      };
    },
  };

  const source: BaseRowWindowSource = {
    operations,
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

  return { store, source, writeRequests };
}

describe('useGridPasteAndFill', () => {
  const columns: readonly BaseGridColumn[] = [
    { id: 'c0', label: '标题', type: 'text', width: 160 },
    { id: 'c1', label: '金额', type: 'number', width: 120 },
    { id: 'c2', label: '备注', type: 'text', width: 160 },
  ];

  it('pastes onto visible filtered/sorted rows via source.operations.writeCells and leaves filtered-out rows untouched', async () => {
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
    expect(harness.writeRequests).toHaveLength(1);
    expect(harness.store.get('r2')?.cells).toMatchObject({ c0: '明川新名', c1: 210 });
    expect(harness.store.get('r0')?.cells).toMatchObject({ c0: '海岳新名', c1: 110 });
    expect(harness.store.get('r1')?.cells).toEqual({ c0: '已筛除行', c1: 150, c2: '不应被改' });
    expect(harness.store.get('r3')?.cells).toEqual({ c0: '另一筛除行', c1: 50, c2: '保持原样' });
    expect(appliedWrites).toHaveLength(4);
    expect(selectedRanges).toEqual([{ startRow: 0, endRow: 1, startCol: 0, endCol: 1 }]);
    scope.stop();
  });

  it('aborts atomically on invalid cell and marks only failing cells on backend rolled_back receipt', async () => {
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
    expect(harness.writeRequests).toHaveLength(0);
    expect(harness.store.get('r2')?.cells.c0).toBe('明川');
    expect(controller.getCellIssue(0, 'r2', 'c1')?.code).toBe('invalid_value');
    expect(controller.getCellIssue(0, 'r2', 'c0')).toBeNull();
    expect(revealed).toEqual([[0, 1]]);

    // 后端返回版本冲突 + rolled_back 时，只标注实际冲突格，不把无辜回滚格标红。
    const staleRow: BaseWindowRow = { rowId: 'r0', version: 99, cells: { c0: '旧', c1: 1 } };
    const conflictController = scope.run(() =>
      useGridPasteAndFill({
        source: ref(harness.source),
        containerId: ref('t1'),
        filter: ref(undefined),
        sorts: ref([]),
        rowCount: ref(2),
        resolvedColumns: computed(() => columns),
        columnIndexById: computed(() => new Map(columns.map((c, i) => [c.id, i]))),
        editorRegistry: ref(DEFAULT_GRID_CELL_EDITOR_REGISTRY),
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
        getCachedRow: idx => (idx === 0 ? { rowId: 'r2', version: 3, cells: { c0: '明川' } } : staleRow),
        isRangeLoaded: () => true,
        applyConfirmedCellWrite: () => true,
        selectRangeBounds: () => {},
        revealCell: () => {},
      })
    );
    if (!conflictController) throw new Error('expected conflict controller');

    expect(await conflictController.pasteClipboardData({ text: '正常\n会冲突' })).toBe(false);
    expect(conflictController.getCellIssue(0, 'r2', 'c0')).toBeNull();
    expect(conflictController.getCellIssue(1, 'r0', 'c0')?.code).toBe('version_conflict');
    scope.stop();
  });

  it('fills downward via source.operations.writeCells', async () => {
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
    expect(harness.writeRequests).toHaveLength(1);
    expect(harness.store.get('r0')?.cells).toMatchObject({ c0: '明川', c1: 200 });
    scope.stop();
  });

  it('clears multi-cell selection via writeCells and keeps data intact when copy fails during cut', async () => {
    const harness = createVisibleViewHarness();
    const appliedWrites: Array<{ rowId: string; columnId: string; value: JsonValue; version: number }> = [];
    const scope = effectScope();
    const bounds = computed<GridNormalizedBounds>(() => ({
      startRow: 0,
      endRow: 1,
      startCol: 0,
      endCol: 1,
      rowCount: 2,
      colCount: 2,
      anchorRowId: 'r2',
      anchorColumnId: 'c0',
      focusRowId: 'r0',
      focusColumnId: 'c1',
    }));

    const pasteController = scope.run(() =>
      useGridPasteAndFill({
        source: ref(harness.source),
        containerId: ref('t1'),
        filter: ref(undefined),
        sorts: ref([]),
        rowCount: ref(2),
        resolvedColumns: computed(() => columns),
        columnIndexById: computed(() => new Map(columns.map((c, i) => [c.id, i]))),
        editorRegistry: ref(DEFAULT_GRID_CELL_EDITOR_REGISTRY),
        selectionBounds: bounds,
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
        selectRangeBounds: () => {},
        revealCell: () => {},
      })
    );
    if (!pasteController) throw new Error('expected paste controller');

    // 先测剪切时剪贴板写入失败：不得触发 writeCells，原值保持完整。
    let failCopy = true;
    const copiedPayloads: GridClipboardPayload[] = [];
    const copyController = scope.run(() =>
      useGridCopyController({
        source: ref(harness.source),
        containerId: ref('t1'),
        filter: ref(undefined),
        sorts: ref([]),
        resolvedColumns: computed(() => columns),
        editorRegistry: ref(DEFAULT_GRID_CELL_EDITOR_REGISTRY),
        selectionBounds: bounds,
        getCachedRow: () => undefined,
        isRangeLoaded: () => false,
        clipboardWriter: ref(async payload => {
          if (failCopy) throw new Error('剪贴板拒写');
          copiedPayloads.push(payload);
        }),
      })
    );
    if (!copyController) throw new Error('expected copy controller');

    const failedCutCopy = await copyController.copySelection();
    expect(failedCutCopy).toBeNull();
    expect(harness.writeRequests).toHaveLength(0);
    expect(harness.store.get('r2')?.cells.c0).toBe('明川');

    // 复制成功后走同一条 writeCells 清格，四格全部写入 null 并推进版本，未筛选出的 r1 不受影响。
    failCopy = false;
    const succeededCutCopy = await copyController.copySelection();
    expect(succeededCutCopy?.text).toBe('明川\t200\n海岳\t100');
    expect(copiedPayloads).toHaveLength(1);
    expect(await pasteController.clearSelection()).toBe(true);
    expect(harness.writeRequests).toHaveLength(1);
    expect(harness.writeRequests[0].cells.map(c => `${c.rowId}:${c.columnId}=${String(c.value)}`)).toEqual([
      'r2:c0=null',
      'r2:c1=null',
      'r0:c0=null',
      'r0:c1=null',
    ]);
    expect(harness.store.get('r2')?.cells).toEqual({ c0: null, c1: null, c2: '备注B' });
    expect(harness.store.get('r0')?.cells).toEqual({ c0: null, c1: null, c2: '备注A' });
    expect(harness.store.get('r1')?.cells).toEqual({ c0: '已筛除行', c1: 150, c2: '不应被改' });
    expect(appliedWrites.every(item => item.value === null)).toBe(true);
    scope.stop();
  });
});

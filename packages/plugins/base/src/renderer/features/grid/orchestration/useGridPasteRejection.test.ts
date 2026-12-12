import type { BaseRowWindowSource, BaseWindowRow } from '@plugin/base/shared';
import { computed, effectScope, ref } from 'vue';
import { describe, expect, it } from 'vitest';
import type { BaseGridColumn } from '../definitions/gridTypes';
import { DEFAULT_GRID_CELL_EDITOR_REGISTRY } from '../functions/cellEditors';
import type { GridNormalizedBounds } from '../functions/gridSelection';
import { useGridPasteAndFill } from './useGridPasteAndFill';

describe('useGridPasteAndFill batch rejection summary', () => {
  const columns: readonly BaseGridColumn[] = [
    {
      id: 'c2',
      label: '状态',
      type: 'status',
      width: 120,
      options: [
        { id: 'st_todo', name: '待办', category: 'todo', color: 'gray' },
        { id: 'st_doing', name: '进行中', category: 'doing', color: 'blue' },
        { id: 'st_done', name: '已完成', category: 'done', color: 'green' },
      ],
    },
  ];

  const rows: readonly BaseWindowRow[] = [
    { rowId: 'r_normal', version: 1, cells: { c2: 'st_todo' } },
    { rowId: 'r_claimed', version: 2, cells: { c2: 'st_doing' } },
  ];

  function createRejectionSource(mode: 'claimed' | 'conflict'): BaseRowWindowSource {
    return {
      operations: {
        async addRow() {
          return { ok: false, code: 'unsupported', message: '' };
        },
        async deleteRow() {
          return { ok: false, code: 'unsupported', message: '' };
        },
        async moveRow() {
          return { ok: false, code: 'unsupported', message: '' };
        },
        async saveViewColumns() {
          return { ok: true, result: { viewId: 'v', revision: 1 } };
        },
        async writeCells(req) {
          const isClaimed = mode === 'claimed';
          const code = isClaimed ? 'user_interface_required' : 'version_conflict';
          const message = isClaimed
            ? '请在任务的状态格中直接确认收回领取。'
            : '行版本已变为 5。';
          return {
            ok: false,
            code,
            message,
            cells: req.cells.map(c => ({
              rowId: c.rowId,
              columnId: c.columnId,
              code: c.rowId === 'r_claimed' && c.columnId === 'c2' ? code : 'rolled_back',
            })),
          };
        },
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
        return { ok: false, code: 'not_found', message: '' };
      },
    };
  }

  function createController(source: BaseRowWindowSource, startRow: number) {
    const scope = effectScope();
    const rowId = rows[startRow].rowId;
    const bounds: GridNormalizedBounds = {
      startRow,
      endRow: startRow,
      startCol: 0,
      endCol: 0,
      rowCount: 1,
      colCount: 1,
      anchorRowId: rowId,
      anchorColumnId: 'c2',
      focusRowId: rowId,
      focusColumnId: 'c2',
    };
    const controller = scope.run(() =>
      useGridPasteAndFill({
        source: ref(source),
        containerId: ref('t_task'),
        filter: ref(undefined),
        sorts: ref([]),
        rowCount: ref(rows.length),
        resolvedColumns: computed(() => columns),
        columnIndexById: computed(() => new Map([['c2', 0]])),
        editorRegistry: ref(DEFAULT_GRID_CELL_EDITOR_REGISTRY),
        selectionBounds: computed(() => bounds),
        activeCell: computed(() => ({ rowId, columnId: 'c2', rowIndex: startRow, columnIndex: 0 })),
        getCachedRow: idx => rows[idx],
        isRangeLoaded: () => true,
        applyConfirmedCellWrite: () => true,
        selectRangeBounds: () => {},
        revealCell: () => {},
      })
    );
    if (!controller) throw new Error('expected paste controller');
    return { controller, scope };
  }

  it('tells the user the whole batch was not written when a multi-row paste hits a claimed task', async () => {
    const { controller, scope } = createController(createRejectionSource('claimed'), 0);
    expect(await controller.pasteClipboardData({ text: '已完成\n已完成' })).toBe(false);
    expect(controller.state.value.summaryMessage).toBe('整批未写入：标出的任务正由对话进行中，请先逐条改它们的状态');
    expect(controller.getCellIssue(0, 'r_normal', 'c2')).toBeNull();
    expect(controller.getCellIssue(1, 'r_claimed', 'c2')?.message).toBe(
      '请在任务的状态格中直接确认收回领取。'
    );
    scope.stop();
  });

  it('prefixes multi-row non-task atomic rollback with whole-batch notice while keeping single-cell direct reason', async () => {
    const multi = createController(createRejectionSource('conflict'), 0);
    expect(await multi.controller.pasteClipboardData({ text: '已完成\n已完成' })).toBe(false);
    expect(multi.controller.state.value.summaryMessage).toBe('整批未写入：行版本已变为 5。');
    multi.scope.stop();

    const single = createController(createRejectionSource('claimed'), 1);
    expect(await single.controller.pasteClipboardData({ text: '已完成' })).toBe(false);
    expect(single.controller.state.value.summaryMessage).toBe(
      '请在任务的状态格中直接确认收回领取。'
    );
    single.scope.stop();
  });
});

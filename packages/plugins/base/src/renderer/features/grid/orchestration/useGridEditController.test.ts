import type { JsonValue } from '@app/schemas';
import type { BaseRowWindowSource, BaseWindowRow } from '@plugin/base/shared';
import { ref } from 'vue';
import { describe, expect, it } from 'vitest';
import type { BaseGridColumn } from '../definitions/gridTypes';
import { DEFAULT_GRID_CELL_EDITOR_REGISTRY } from '../functions/cellEditors';
import { useGridEditController } from './useGridEditController';

function createConflictSource() {
  let rowVersion = 1;
  let cellValue: JsonValue = '初始值';
  let rowDeleted = false;

  const source: BaseRowWindowSource = {
    async readWindow() {
      if (rowDeleted) return { start: 0, rows: [], nextCursor: null };
      const row: BaseWindowRow = {
        rowId: 'r0',
        version: rowVersion,
        cells: { c0: cellValue },
      };
      return { start: 0, rows: [row], nextCursor: null };
    },
    async count() {
      return rowDeleted ? 0 : 1;
    },
    async locate(_query, rowId) {
      return !rowDeleted && rowId === 'r0' ? 0 : null;
    },
    subscribe() {
      return () => {};
    },
    async writeCell(req) {
      if (rowDeleted || req.rowId !== 'r0') {
        return { ok: false, code: 'not_found', message: '找不到目标单元格' };
      }
      if (req.expectedVersion !== rowVersion) {
        return { ok: false, code: 'version_conflict', message: '行版本已变化，请重新读取。' };
      }
      rowVersion += 1;
      cellValue = req.value;
      return { ok: true, result: { rowId: req.rowId, columnId: req.columnId, version: rowVersion } };
    },
  };

  return {
    source,
    getState: () => ({ rowVersion, cellValue }),
    remoteUpdate: (nextValue: JsonValue) => {
      rowVersion += 1;
      cellValue = nextValue;
    },
    remoteDelete: () => {
      rowDeleted = true;
    },
  };
}

describe('useGridEditController version conflict resolution', () => {
  const column: BaseGridColumn = { id: 'c0', label: '标题', type: 'text', width: 160 };

  it('fetches remote latest value on conflict and commits draft when user chooses use-mine', async () => {
    const mock = createConflictSource();
    const cachedRow: { rowId: string; version: number; cells: Record<string, JsonValue> } = {
      rowId: 'r0',
      version: 1,
      cells: { c0: '初始值' },
    };

    const controller = useGridEditController({
      source: ref(mock.source),
      containerId: ref('sample'),
      registry: ref(DEFAULT_GRID_CELL_EDITOR_REGISTRY),
      getRow: () => cachedRow,
      applyConfirmedWrite: (_rowId, colId, value, version) => {
        cachedRow.cells[colId] = value;
        cachedRow.version = version;
      },
    });

    expect(controller.startEdit({ rowIndex: 0, column })).toBe(true);
    controller.setDraft('我的改稿');

    // 提交前对方先改了同一格
    mock.remoteUpdate('对方已提交的版本');

    expect(await controller.commitEdit()).toBe(false);
    expect(controller.session.value?.draft).toBe('我的改稿');
    expect(controller.session.value?.conflict).toEqual({
      latestValue: '对方已提交的版本',
      latestDisplay: '对方已提交的版本',
      latestVersion: 2,
      rowMissing: false,
    });

    // 用户选“用我的”：按版本 2 重提成功并推进到版本 3
    expect(await controller.resolveConflictUseMine()).toBe(true);
    expect(controller.session.value).toBeNull();
    expect(mock.getState()).toEqual({ rowVersion: 3, cellValue: '我的改稿' });
    expect(cachedRow).toEqual({ rowId: 'r0', version: 3, cells: { c0: '我的改稿' } });
  });

  it('discards draft and syncs remote latest value into cache when user chooses use-latest', async () => {
    const mock = createConflictSource();
    const cachedRow: { rowId: string; version: number; cells: Record<string, JsonValue> } = {
      rowId: 'r0',
      version: 1,
      cells: { c0: '初始值' },
    };

    const controller = useGridEditController({
      source: ref(mock.source),
      containerId: ref('sample'),
      registry: ref(DEFAULT_GRID_CELL_EDITOR_REGISTRY),
      getRow: () => cachedRow,
      applyConfirmedWrite: (_rowId, colId, value, version) => {
        cachedRow.cells[colId] = value;
        cachedRow.version = version;
      },
    });

    controller.startEdit({ rowIndex: 0, column });
    controller.setDraft('本地草稿');
    mock.remoteUpdate('对方最终值');

    expect(await controller.commitEdit()).toBe(false);
    expect(controller.session.value?.conflict?.latestValue).toBe('对方最终值');

    // 用户选“用最新的”：放弃草稿并把远端最新值和版本同步回本地缓存
    expect(controller.resolveConflictUseLatest()).toBe(true);
    expect(controller.session.value).toBeNull();
    expect(mock.getState()).toEqual({ rowVersion: 2, cellValue: '对方最终值' });
    expect(cachedRow).toEqual({ rowId: 'r0', version: 2, cells: { c0: '对方最终值' } });
  });
});

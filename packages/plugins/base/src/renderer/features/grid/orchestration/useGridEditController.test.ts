// @vitest-environment jsdom
import type { JsonValue } from '@app/schemas';
import type {
  BaseCellWrite,
  BaseCellWriteReceipt,
  BaseRowWindowSource,
  BaseWindowRow,
} from '@plugin/base/shared';
import { ref } from 'vue';
import { describe, expect, it, vi } from 'vitest';
import type { BaseGridColumn } from '../definitions/gridTypes';
import { DEFAULT_GRID_CELL_EDITOR_REGISTRY } from '../functions/cellEditors';
import { readRowsByQuery } from '../../rowWindowTransport/queryRowReader';
import { useGridEditController, type GridCommittedCellEdit } from './useGridEditController';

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
      if (req.expectedVersion !== rowVersion && req.expectedValue !== cellValue) {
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
      tableRows: ref(readRowsByQuery(mock.source)),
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
      message: '行版本已变化，请重新读取。',
    });

    // 用户选“用我的”：按版本 2 重提成功并推进到版本 3
    expect(await controller.resolveConflictUseMine()).toBe(true);
    expect(controller.session.value).toBeNull();
    expect(mock.getState()).toEqual({ rowVersion: 3, cellValue: '我的改稿' });
    expect(cachedRow).toEqual({ rowId: 'r0', version: 3, cells: { c0: '我的改稿' } });
  });

  it('saves the draft without a conflict when only another cell of the record changed', async () => {
    const note: BaseGridColumn = { id: 'c_note', label: '备注', type: 'text', width: 160 };
    const stored = { version: 1, cells: { c_note: '旧备注', c_heat: 10 } as Record<string, JsonValue> };
    let cached: BaseWindowRow = { rowId: 'r0', version: 1, cells: { ...stored.cells } };
    const requests: BaseCellWrite[] = [];
    const source: BaseRowWindowSource = {
      ...createConflictSource().source,
      async writeCell(req) {
        requests.push(req);
        if (req.expectedVersion !== stored.version && req.expectedValue !== stored.cells[req.columnId])
          return { ok: false, code: 'version_conflict', message: '行版本已变化，请重新读取。' };
        stored.version += 1;
        stored.cells[req.columnId] = req.value;
        return { ok: true, result: { rowId: 'r0', columnId: req.columnId, version: stored.version } };
      },
    };
    const committed: GridCommittedCellEdit[] = [];
    const controller = useGridEditController({
      source: ref(source),
      tableRows: ref(readRowsByQuery(source)),
      containerId: ref('sample'),
      registry: ref(DEFAULT_GRID_CELL_EDITOR_REGISTRY),
      getRow: () => cached,
      applyConfirmedWrite: (_rowId, columnId, value, version) => {
        cached = { ...cached, version, cells: { ...cached.cells, [columnId]: value } };
      },
      onCellWriteCommitted: edit => committed.push(edit),
    });

    controller.startEdit({ rowIndex: 0, column: note });
    controller.setDraft('我写的备注');
    // 输入期间脚本更新了同一行的热度。
    stored.version = 2;
    stored.cells.c_heat = 99;

    expect(await controller.commitEdit()).toBe(true);
    expect(controller.session.value).toBeNull();
    expect(requests).toEqual([
      {
        containerId: 'sample',
        rowId: 'r0',
        columnId: 'c_note',
        expectedVersion: 1,
        value: '我写的备注',
        expectedValue: '旧备注',
      },
    ]);
    expect(stored).toEqual({ version: 3, cells: { c_note: '我写的备注', c_heat: 99 } });
    // 本地热度还是旧值：版本留在 1，随后的变更通知才会触发重读。
    expect(cached).toEqual({ rowId: 'r0', version: 1, cells: { c_note: '我写的备注', c_heat: 10 } });
    // 撤销记录写入前的实际版本，据此知道中间有别人的改动。
    expect(committed).toEqual([
      {
        rowId: 'r0',
        columnId: 'c_note',
        beforeValue: '旧备注',
        afterValue: '我写的备注',
        baseVersion: 2,
        version: 3,
      },
    ]);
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
      tableRows: ref(readRowsByQuery(mock.source)),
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

    // 用户选“用最新的”：放弃草稿并显示远端最新值。对方可能同时改了这一行别的格，
    // 版本仍记开始编辑时的，等变更通知重读整行。
    expect(controller.resolveConflictUseLatest()).toBe(true);
    expect(controller.session.value).toBeNull();
    expect(mock.getState()).toEqual({ rowVersion: 2, cellValue: '对方最终值' });
    expect(cachedRow).toEqual({ rowId: 'r0', version: 1, cells: { c0: '对方最终值' } });
  });
  it('use-mine with a draft equal to the other side shows the latest value without writing again', async () => {
    const mock = createConflictSource();
    const cachedRow: { rowId: string; version: number; cells: Record<string, JsonValue> } = {
      rowId: 'r0',
      version: 1,
      cells: { c0: '初始值' },
    };
    const writeCell = vi.spyOn(mock.source, 'writeCell');

    const controller = useGridEditController({
      source: ref(mock.source),
      tableRows: ref(readRowsByQuery(mock.source)),
      containerId: ref('sample'),
      registry: ref(DEFAULT_GRID_CELL_EDITOR_REGISTRY),
      getRow: () => cachedRow,
      applyConfirmedWrite: (_rowId, colId, value, version) => {
        cachedRow.cells[colId] = value;
        cachedRow.version = version;
      },
    });

    controller.startEdit({ rowIndex: 0, column });
    controller.setDraft('两边写成一样');
    mock.remoteUpdate('两边写成一样');
    expect(await controller.commitEdit()).toBe(false);
    expect(writeCell).toHaveBeenCalledTimes(1);

    // 我的草稿和对方的值相同：不再写第二次，整行由变更通知重读。
    expect(await controller.resolveConflictUseMine()).toBe(true);
    expect(controller.session.value).toBeNull();
    expect(writeCell).toHaveBeenCalledTimes(1);
    expect(mock.getState()).toEqual({ rowVersion: 2, cellValue: '两边写成一样' });
    expect(cachedRow).toEqual({ rowId: 'r0', version: 1, cells: { c0: '两边写成一样' } });
  });

  it('reads conflict latest state from the whole-table reader when the view source no longer contains the row', async () => {
    const mock = createConflictSource();
    const viewSource: BaseRowWindowSource = {
      ...mock.source,
      async locate() {
        return null;
      },
      async readWindow() {
        return { start: 0, rows: [], nextCursor: null };
      },
    };
    const cachedRow: { rowId: string; version: number; cells: Record<string, JsonValue> } = {
      rowId: 'r0',
      version: 1,
      cells: { c0: '初始值' },
    };
    const tableRows = readRowsByQuery(mock.source);
    const locate = vi.spyOn(tableRows, 'locate');

    const controller = useGridEditController({
      source: ref(viewSource),
      tableRows: ref(tableRows),
      containerId: ref('sample'),
      registry: ref(DEFAULT_GRID_CELL_EDITOR_REGISTRY),
      getRow: () => cachedRow,
      applyConfirmedWrite: (_rowId, colId, value, version) => {
        cachedRow.cells[colId] = value;
        cachedRow.version = version;
      },
    });

    controller.startEdit({ rowIndex: 0, column });
    controller.setDraft('我的改稿');
    mock.remoteUpdate('对方已提交的版本');

    expect(await controller.commitEdit()).toBe(false);
    expect(locate).toHaveBeenCalledWith({ containerId: 'sample', sorts: [] }, 'r0');
    expect(controller.session.value?.conflict).toMatchObject({
      latestValue: '对方已提交的版本',
      latestVersion: 2,
      rowMissing: false,
    });

    // “用我的”仍按远端最新版本提交，不因记录离开当前视图而只能丢弃草稿。
    expect(await controller.resolveConflictUseMine()).toBe(true);
    expect(controller.session.value).toBeNull();
    expect(mock.getState()).toEqual({ rowVersion: 3, cellValue: '我的改稿' });
    expect(cachedRow).toEqual({ rowId: 'r0', version: 3, cells: { c0: '我的改稿' } });
  });

  it('still reports a missing row when the whole-table reader no longer contains it', async () => {
    const mock = createConflictSource();
    const cachedRow: { rowId: string; version: number; cells: Record<string, JsonValue> } = {
      rowId: 'r0',
      version: 1,
      cells: { c0: '初始值' },
    };
    const conflictSource: BaseRowWindowSource = {
      ...mock.source,
      async writeCell() {
        return { ok: false, code: 'version_conflict', message: '版本冲突' };
      },
    };
    const emptyTable: BaseRowWindowSource = {
      ...mock.source,
      async locate() {
        return null;
      },
      async readWindow() {
        return { start: 0, rows: [], nextCursor: null };
      },
    };
    const refreshAfterMissingRow = vi.fn();
    const controller = useGridEditController({
      source: ref(conflictSource),
      tableRows: ref(readRowsByQuery(emptyTable)),
      containerId: ref('sample'),
      registry: ref(DEFAULT_GRID_CELL_EDITOR_REGISTRY),
      getRow: () => cachedRow,
      applyConfirmedWrite: () => {},
      refreshAfterMissingRow,
    });

    controller.startEdit({ rowIndex: 0, column });
    controller.setDraft('本地草稿');

    expect(await controller.commitEdit()).toBe(false);
    expect(controller.session.value?.conflict).toMatchObject({
      latestValue: null,
      latestVersion: 0,
      rowMissing: true,
    });
    expect(controller.resolveConflictUseLatest()).toBe(true);
    expect(refreshAfterMissingRow).toHaveBeenCalledOnce();
  });
});

describe('useGridEditController IPC failure and hang recovery', () => {
  const column: BaseGridColumn = { id: 'c0', label: '标题', type: 'text', width: 160 };

  it('recovers from writeCell rejection, preserves draft, shows message, and succeeds on retry', async () => {
    let attempts = 0;
    const cachedRow: { rowId: string; version: number; cells: Record<string, JsonValue> } = {
      rowId: 'r0',
      version: 1,
      cells: { c0: '旧标题' },
    };
    const source: BaseRowWindowSource = {
      async readWindow() {
        return { start: 0, rows: [cachedRow], nextCursor: null };
      },
      async count() {
        return 1;
      },
      async locate() {
        return 0;
      },
      subscribe() {
        return () => {};
      },
      async writeCell(req) {
        attempts += 1;
        if (attempts === 1) {
          throw new Error('IPC channel closed');
        }
        return {
          ok: true,
          result: { rowId: req.rowId, columnId: req.columnId, version: req.expectedVersion + 1 },
        };
      },
    };

    const controller = useGridEditController({
      source: ref(source),
      tableRows: ref(readRowsByQuery(source)),
      containerId: ref('sample'),
      registry: ref(DEFAULT_GRID_CELL_EDITOR_REGISTRY),
      getRow: () => cachedRow,
      applyConfirmedWrite: (_rowId, colId, value, version) => {
        cachedRow.cells[colId] = value;
        cachedRow.version = version;
      },
    });

    controller.startEdit({ rowIndex: 0, column });
    controller.setDraft('新标题草稿');

    expect(await controller.commitEdit()).toBe(false);
    expect(controller.session.value?.submitting).toBe(false);
    expect(controller.session.value?.draft).toBe('新标题草稿');
    expect(controller.session.value?.errorMessage).toContain('IPC channel closed');

    // 允许继续修改草稿并直接重试提交成功
    controller.setDraft('新标题草稿-重试');
    expect(await controller.commitEdit()).toBe(true);
    expect(controller.session.value).toBeNull();
    expect(cachedRow).toEqual({ rowId: 'r0', version: 2, cells: { c0: '新标题草稿-重试' } });
  });

  it('exits submitting on hung writeCell timeout, ignores late stale response, and allows retry', async () => {
    vi.useFakeTimers();
    try {
      let resolveHung!: (receipt: BaseCellWriteReceipt) => void;
      let calls = 0;
      const confirmedWrites: Array<{ value: JsonValue; version: number }> = [];
      const cachedRow: { rowId: string; version: number; cells: Record<string, JsonValue> } = {
        rowId: 'r0',
        version: 1,
        cells: { c0: '初始值' },
      };

      const source: BaseRowWindowSource = {
        async readWindow() {
          return { start: 0, rows: [cachedRow], nextCursor: null };
        },
        async count() {
          return 1;
        },
        async locate() {
          return 0;
        },
        subscribe() {
          return () => {};
        },
        writeCell(req) {
          calls += 1;
          if (calls === 1) {
            return new Promise<BaseCellWriteReceipt>(resolve => {
              resolveHung = resolve;
            });
          }
          return Promise.resolve({
            ok: true,
            result: { rowId: req.rowId, columnId: req.columnId, version: req.expectedVersion + 1 },
          });
        },
      };

      const controller = useGridEditController({
        source: ref(source),
        tableRows: ref(readRowsByQuery(source)),
        containerId: ref('sample'),
        registry: ref(DEFAULT_GRID_CELL_EDITOR_REGISTRY),
        getRow: () => cachedRow,
        applyConfirmedWrite: (_rowId, colId, value, version) => {
          confirmedWrites.push({ value, version });
          cachedRow.cells[colId] = value;
          cachedRow.version = version;
        },
        commitTimeoutMs: 500,
      });

      controller.startEdit({ rowIndex: 0, column });
      controller.setDraft('待提交内容');

      const pendingCommit = controller.commitEdit();
      expect(controller.session.value?.submitting).toBe(true);

      await vi.advanceTimersByTimeAsync(500);
      expect(await pendingCommit).toBe(false);
      expect(controller.session.value?.submitting).toBe(false);
      expect(controller.session.value?.draft).toBe('待提交内容');
      expect(controller.session.value?.errorMessage).toContain('超时');

      // 挂起的那次旧请求迟到返回时，不得偷偷覆盖状态或污染缓存。
      resolveHung({ ok: true, result: { rowId: 'r0', columnId: 'c0', version: 99 } });
      await Promise.resolve();
      expect(confirmedWrites).toEqual([]);
      expect(controller.session.value?.draft).toBe('待提交内容');

      // 用户重新提交能够正常落库。
      expect(await controller.commitEdit()).toBe(true);
      expect(controller.session.value).toBeNull();
      expect(confirmedWrites).toEqual([{ value: '待提交内容', version: 2 }]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('exits submitting if conflict refresh throws after version_conflict', async () => {
    const cachedRow: { rowId: string; version: number; cells: Record<string, JsonValue> } = {
      rowId: 'r0',
      version: 1,
      cells: { c0: '初始值' },
    };
    const source: BaseRowWindowSource = {
      async readWindow() {
        return { start: 0, rows: [cachedRow], nextCursor: null };
      },
      async count() {
        return 1;
      },
      async locate() {
        throw new Error('后端连接中断');
      },
      subscribe() {
        return () => {};
      },
      async writeCell() {
        return { ok: false, code: 'version_conflict', message: '版本冲突' };
      },
    };

    const controller = useGridEditController({
      source: ref(source),
      tableRows: ref(readRowsByQuery(source)),
      containerId: ref('sample'),
      registry: ref(DEFAULT_GRID_CELL_EDITOR_REGISTRY),
      getRow: () => cachedRow,
      applyConfirmedWrite: () => {},
    });

    controller.startEdit({ rowIndex: 0, column });
    controller.setDraft('修改草稿');

    expect(await controller.commitEdit()).toBe(false);
    expect(controller.session.value?.submitting).toBe(false);
    expect(controller.session.value?.draft).toBe('修改草稿');
    expect(controller.session.value?.errorMessage).toContain('后端连接中断');
  });

  it('ignores late writeCell result when edit is cancelled while submitting', async () => {
    let resolvePending!: (receipt: BaseCellWriteReceipt) => void;
    const confirmedWrites: JsonValue[] = [];
    const cachedRow: { rowId: string; version: number; cells: Record<string, JsonValue> } = {
      rowId: 'r0',
      version: 1,
      cells: { c0: '初始值' },
    };
    const source: BaseRowWindowSource = {
      async readWindow() {
        return { start: 0, rows: [cachedRow], nextCursor: null };
      },
      async count() {
        return 1;
      },
      async locate() {
        return 0;
      },
      subscribe() {
        return () => {};
      },
      writeCell() {
        return new Promise<BaseCellWriteReceipt>(resolve => {
          resolvePending = resolve;
        });
      },
    };

    const controller = useGridEditController({
      source: ref(source),
      tableRows: ref(readRowsByQuery(source)),
      containerId: ref('sample'),
      registry: ref(DEFAULT_GRID_CELL_EDITOR_REGISTRY),
      getRow: () => cachedRow,
      applyConfirmedWrite: (_rowId, _colId, value) => {
        confirmedWrites.push(value);
      },
      commitTimeoutMs: 5_000,
    });

    controller.startEdit({ rowIndex: 0, column });
    controller.setDraft('取消前草稿');
    const pendingCommit = controller.commitEdit();
    controller.cancelEdit();
    expect(controller.session.value).toBeNull();

    resolvePending({ ok: true, result: { rowId: 'r0', columnId: 'c0', version: 2 } });
    expect(await pendingCommit).toBe(false);
    expect(confirmedWrites).toEqual([]);
  });

  it('toggles checkbox immediately and triggers structured presentation refresh on commitValue', async () => {
    let refreshCount = 0;
    const cachedRow: { rowId: string; version: number; cells: Record<string, JsonValue> } = {
      rowId: 'r0',
      version: 1,
      cells: {
        c_check: false,
        c_rel: { kind: 'relation', targets: [{ kind: 'record', id: 't1' }] },
      },
    };
    const source: BaseRowWindowSource = {
      async readWindow() {
        return { start: 0, rows: [cachedRow], nextCursor: null };
      },
      async count() {
        return 1;
      },
      async locate() {
        return 0;
      },
      subscribe() {
        return () => {};
      },
      async writeCell(req) {
        return {
          ok: true,
          result: { rowId: req.rowId, columnId: req.columnId, version: req.expectedVersion + 1 },
        };
      },
    };

    const controller = useGridEditController({
      source: ref(source),
      tableRows: ref(readRowsByQuery(source)),
      containerId: ref('sample'),
      registry: ref(DEFAULT_GRID_CELL_EDITOR_REGISTRY),
      getRow: () => cachedRow,
      applyConfirmedWrite: (_rowId, colId, value, version) => {
        cachedRow.cells[colId] = value;
        cachedRow.version = version;
      },
      refreshAfterStructuredWrite: () => {
        refreshCount += 1;
      },
    });

    const checkboxCol: BaseGridColumn = { id: 'c_check', label: '审核', type: 'checkbox', width: 84 };
    expect(await controller.toggleCheckboxCell({ rowIndex: 0, column: checkboxCol })).toBe(true);
    expect(cachedRow.cells.c_check).toBe(true);
    expect(cachedRow.version).toBe(2);
    expect(refreshCount).toBe(0);

    const relationCol: BaseGridColumn = { id: 'c_rel', label: '关系', type: 'relation', width: 180 };
    expect(controller.startEdit({ rowIndex: 0, column: relationCol })).toBe(true);
    const nextRel = { kind: 'relation', targets: [{ kind: 'record', id: 't2' }] };
    expect(await controller.commitValue(nextRel)).toBe(true);
    expect(cachedRow.cells.c_rel).toEqual(nextRel);
    expect(cachedRow.version).toBe(3);
    expect(refreshCount).toBe(1);
  });
});

describe('useGridEditController confirmation before write', () => {
  const column: BaseGridColumn = { id: 'c0', label: '标题', type: 'text', width: 160 };

  function setup(confirmCellWrite: BaseRowWindowSource['confirmCellWrite']) {
    const mock = createConflictSource();
    const cachedRow: { rowId: string; version: number; cells: Record<string, JsonValue> } = {
      rowId: 'r0',
      version: 1,
      cells: { c0: '初始值' },
    };
    const controller = useGridEditController({
      source: ref({ ...mock.source, confirmCellWrite }),
      tableRows: ref(readRowsByQuery(mock.source)),
      containerId: ref('sample'),
      registry: ref(DEFAULT_GRID_CELL_EDITOR_REGISTRY),
      getRow: () => cachedRow,
      applyConfirmedWrite: (_rowId, colId, value, version) => {
        cachedRow.cells[colId] = value;
        cachedRow.version = version;
      },
    });
    return { mock, controller };
  }

  it('写入人确认过的值，即使确认框弹出时编辑器因失焦被取消', async () => {
    let answer: (confirmed: boolean) => void = () => {};
    const { mock, controller } = setup(() => new Promise<boolean>(resolve => (answer = resolve)));
    controller.startEdit({ rowIndex: 0, column });
    controller.setDraft('完成');
    const committing = controller.commitEdit();
    await Promise.resolve();
    // 真机顺序：确认框抢走焦点，编辑器按取消收尾；之后人点确认。
    controller.cancelEdit();
    answer(true);
    expect(await committing).toBe(true);
    expect(mock.getState()).toEqual({ rowVersion: 2, cellValue: '完成' });
  });

  it('人选择不改时不写，编辑器保持关闭', async () => {
    const { mock, controller } = setup(async () => false);
    controller.startEdit({ rowIndex: 0, column });
    controller.setDraft('完成');
    expect(await controller.commitEdit()).toBe(false);
    expect(controller.session.value).toBeNull();
    expect(mock.getState()).toEqual({ rowVersion: 1, cellValue: '初始值' });
  });
});

describe('click-to-write cells pressed in quick succession', () => {
  const done: BaseGridColumn = { id: 'c_done', label: '已审核', type: 'checkbox', width: 84 };
  const score: BaseGridColumn = { id: 'c_score', label: '评分', type: 'rating', width: 140 };
  const amount: BaseGridColumn = { id: 'c_amount', label: '金额', type: 'number', width: 140 };
  const star = (value: number): Element => {
    const element = document.createElement('span');
    element.setAttribute('data-rating-star', String(value));
    return element;
  };

  /** 与后端同一条规则：行版本变了，但这一格仍是期望值时照常写入；每次写入都要过一会儿才有回执。 */
  function setup(respond: () => Promise<void> = () => new Promise(resolve => setTimeout(resolve, 5))) {
    const stored = { version: 1, cells: { c_done: false, c_score: 3, c_amount: 1 } as Record<string, JsonValue> };
    let cached: BaseWindowRow = { rowId: 'r0', version: 1, cells: { ...stored.cells } };
    const base = createConflictSource().source;
    const source: BaseRowWindowSource = {
      ...base,
      async writeCell(req) {
        await respond();
        if (req.expectedVersion !== stored.version && req.expectedValue !== stored.cells[req.columnId])
          return { ok: false, code: 'version_conflict', message: '此记录已更改，请刷新后重试。' };
        stored.version += 1;
        stored.cells[req.columnId] = req.value;
        return { ok: true, result: { rowId: 'r0', columnId: req.columnId, version: stored.version } };
      },
    };
    const committed: JsonValue[][] = [];
    const errors: (string | null)[] = [];
    const controller = useGridEditController({
      source: ref(source),
      tableRows: ref(readRowsByQuery(source)),
      containerId: ref('sample'),
      registry: ref(DEFAULT_GRID_CELL_EDITOR_REGISTRY),
      getRow: () => cached,
      applyConfirmedWrite: (_rowId, columnId, value, version) => {
        cached = { ...cached, version, cells: { ...cached.cells, [columnId]: value } };
      },
      onDirectWriteResult: (_container, _row, _column, error) => errors.push(error),
      onCellWriteCommitted: edit => committed.push([edit.columnId, edit.beforeValue, edit.afterValue]),
      commitTimeoutMs: 200,
    });
    const click = (column: BaseGridColumn, value: number, clickCount = 1) =>
      controller.clickCellValue({ rowIndex: 0, column, target: star(value), clickCount });
    const updateByScript = (columnId: string, value: JsonValue): void => {
      stored.version += 1;
      stored.cells[columnId] = value;
    };
    return { controller, click, stored, committed, errors, updateByScript, cachedRow: () => cached };
  }

  it('keeps every press when a script updates another cell of the same record in between', async () => {
    const t = setup();
    t.updateByScript('c_amount', 42);
    expect(await Promise.all([t.click(score, 5), t.click(score, 2)])).toEqual([true, true]);
    expect(t.stored).toEqual({ version: 4, cells: { c_done: false, c_score: 2, c_amount: 42 } });
    expect(t.errors).toEqual([null, null]);
    // 第二次点按从第一次写入的值算起；本地金额还是旧的，所以版本不推进，留给变更通知重读。
    expect(t.committed).toEqual([
      ['c_score', 3, 5],
      ['c_score', 5, 2],
    ]);
    expect(t.cachedRow()).toEqual({
      rowId: 'r0',
      version: 1,
      cells: { c_done: false, c_score: 2, c_amount: 1 },
    });
  });

  it('refuses a press when the cell itself was changed by someone else', async () => {
    const t = setup();
    t.updateByScript('c_score', 1);
    expect(await t.click(score, 5)).toBe(false);
    expect(t.stored).toEqual({ version: 2, cells: { c_done: false, c_score: 1, c_amount: 1 } });
    expect(t.errors).toHaveLength(1);
    expect(t.errors[0]).toBeTruthy();
  });

  it('writes every press in order, each on top of the one before it', async () => {
    const t = setup();
    expect(
      await Promise.all([
        t.click(score, 5),
        t.click(score, 2),
        t.controller.toggleCheckboxCell({ rowIndex: 0, column: done }),
        t.controller.toggleCheckboxCell({ rowIndex: 0, column: done }),
      ])
    ).toEqual([true, true, true, true]);
    expect(t.stored).toEqual({ version: 5, cells: { c_done: false, c_score: 2, c_amount: 1 } });
    expect(t.errors).toEqual([null, null, null, null]);
    // 每次点按各记一步撤销，起点是前一次写完后的值。
    expect(t.committed).toEqual([
      ['c_score', 3, 5],
      ['c_score', 5, 2],
      ['c_done', false, true],
      ['c_done', true, false],
    ]);
  });

  it('counts a double click on a star once, so the score stays set and a clear stays cleared', async () => {
    const set = setup();
    await Promise.all([set.click(score, 5), set.click(score, 5, 2)]);
    expect(set.stored.cells.c_score).toBe(5);
    const clear = setup();
    await Promise.all([clear.click(score, 3), clear.click(score, 3, 2)]);
    expect(clear.stored.cells.c_score).toBeNull();
  });

  it('waits for the editor that the press just closed in the same record', async () => {
    const t = setup();
    t.controller.startEdit({ rowIndex: 0, column: amount });
    t.controller.setDraft('8');
    const editing = t.controller.commitEdit();
    const pressed = t.controller.toggleCheckboxCell({ rowIndex: 0, column: done });
    expect(await Promise.all([editing, pressed])).toEqual([true, true]);
    expect(t.stored.cells).toEqual({ c_done: true, c_score: 3, c_amount: 8 });
    expect(t.controller.session.value).toBeNull();
  });

  it('keeps accepting presses after one write never came back', async () => {
    let hang = true;
    const t = setup(() => (hang ? new Promise<void>(() => {}) : Promise.resolve()));
    const stuck = t.click(score, 5);
    // 期间开始编辑别的格子，不能连带停掉这次写入的超时。
    t.controller.startEdit({ rowIndex: 0, column: amount });
    t.controller.cancelEdit();
    const next = t.controller.toggleCheckboxCell({ rowIndex: 0, column: done });
    void stuck?.then(() => (hang = false));
    expect(await stuck).toBe(false);
    expect(await next).toBe(true);
    expect(t.stored.cells).toMatchObject({ c_score: 3, c_done: true });
  });
});

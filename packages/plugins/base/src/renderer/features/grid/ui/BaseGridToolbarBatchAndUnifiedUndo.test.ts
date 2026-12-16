// @vitest-environment jsdom
import { showNotice, lastNoticeAction } from '../../../shared/testkit/workspaceNotifications';
import { duplicateColumnInUseMessage } from '../../../../shared/features/columnManagement/messages';
import { SHARED_COMPONENT_LOCALIZATION_PORT_KEY } from '@linnya/renderer-ui/localization';
import type { JsonValue } from '@app/schemas';
import type {
  BaseColumnMutation,
  BaseColumnOperations,
  BaseRowWindowSource,
  BaseWindowRow,
} from '@plugin/base/shared';
import { createApp, h, nextTick, ref, shallowRef } from 'vue';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BaseGridColumn, BaseGridTableSource } from '../definitions/gridTypes';
import { clearTableUndoHistory } from '../orchestration/useTableUndoHistory';
import BaseGrid from './BaseGrid.vue';
import BaseGridViewToolbar from './BaseGridViewToolbar.vue';

function provideTestLocalization(app: ReturnType<typeof createApp>): void {
  app.provide(SHARED_COMPONENT_LOCALIZATION_PORT_KEY, {
    message: (_key: string, fallback: string) => fallback,
  });
}

function stubGeometry(width = 960, height = 480): () => void {
  const prevResizeObserver = globalThis.ResizeObserver;
  const spies = [
    vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(width),
    vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(height),
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(width),
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(height),
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(() => ({
      x: 0,
      y: 0,
      top: 0,
      left: 0,
      right: 160,
      bottom: 32,
      width: 160,
      height: 32,
      toJSON: () => ({}),
    })),
  ];
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;

  return () => {
    globalThis.ResizeObserver = prevResizeObserver;
    for (const spy of spies) spy.mockRestore();
  };
}

async function flushUi(): Promise<void> {
  await nextTick();
  await Promise.resolve();
  await new Promise(resolve => setTimeout(resolve, 25));
  await nextTick();
}

function createHarness(options?: {
  readonly containerId?: string;
  readonly undoConflictOnSecondUndo?: boolean;
  readonly deferLayoutSync?: boolean;
}) {
  const containerId = options?.containerId ?? 'tbl_batch_unified_undo';
  let layoutRevision = 1;
  let changeSeq = 0;

  const initialColumns: BaseGridColumn[] = [
    { id: 'c_title', label: '标题', type: 'text', width: 200 },
    { id: 'c_words', label: '字数', type: 'number', width: 120 },
    { id: 'c_note', label: '备注', type: 'text', width: 160 },
  ];
  const columnsRef = ref<readonly BaseGridColumn[]>([...initialColumns]);
  let backendColumns: readonly BaseGridColumn[] = [...initialColumns];
  const readWindowErrors: Error[] = [];

  const commitColumns = (next: readonly BaseGridColumn[]): void => {
    backendColumns = [...next];
    if (!options?.deferLayoutSync) {
      columnsRef.value = [...next];
    }
  };
  const syncDeferredLayout = (): void => {
    columnsRef.value = [...backendColumns];
  };
  interface MutableRow {
    rowId: string;
    version: number;
    cells: Record<string, JsonValue | undefined>;
  }
  const rowsStore: MutableRow[] = [
    {
      rowId: 'r1',
      version: 1,
      cells: { c_title: '第一篇', c_words: 1200, c_note: '初稿' },
    },
    {
      rowId: 'r2',
      version: 1,
      cells: { c_title: '第二篇', c_words: 2400, c_note: '润色' },
    },
  ];
  const deletedRows = new Map<string, MutableRow>();
  const columnSnapshots = new Map<string, readonly BaseGridColumn[]>();
  const columnMutations: BaseColumnMutation[] = [];

  const columnOperations: BaseColumnOperations = {
    createMany: async () => ({ ok: false, code: 'unsupported', message: '此数据源不支持批量建列。' }),
    listTags: vi.fn(async () => []),
    previewType: vi.fn(async req => ({
      ok: true as const,
      result: {
        token: 'tok_1',
        affected: 0,
        cleared: 0,
        samples: [],
        definitionRevision: 1,
        impactKey: 'none',
        expectedLayoutRevision: layoutRevision,
        type: req.type,
      },
    })),
    apply: vi.fn(async (mutation: BaseColumnMutation) => {
      columnMutations.push(mutation);
      if (mutation.kind === 'undo') {
        if (options?.undoConflictOnSecondUndo && mutation.changeId === 'chg_conflict') {
          return {
            ok: false as const,
            code: 'duplicate_column_in_use',
            message: 'Another view uses this copy.',
          };
        }
        const snap = columnSnapshots.get(mutation.changeId);
        if (!snap) {
          return { ok: false as const, code: 'undo_conflict', message: '无法撤销这次列更改。' };
        }
        commitColumns(snap);
        layoutRevision += 1;
        return {
          ok: true as const,
          result: { columnId: snap[0]?.id ?? 'c_title', revision: layoutRevision, changeId: null },
        };
      }

      const prevSnapshot = [...backendColumns];
      const changeId =
        options?.undoConflictOnSecondUndo && mutation.kind === 'duplicate'
          ? 'chg_conflict'
          : `chg_${++changeSeq}`;
      columnSnapshots.set(changeId, prevSnapshot);

      if (mutation.kind === 'create') {
        const colId = `c_new_${changeSeq}`;
        commitColumns([
          ...backendColumns,
          { id: colId, label: mutation.name, type: mutation.type, width: 140 },
        ]);
        layoutRevision += 1;
        return { ok: true as const, result: { columnId: colId, revision: layoutRevision, changeId } };
      }
      if (mutation.kind === 'rename') {
        commitColumns(
          backendColumns.map(c =>
            c.id === mutation.columnId ? { ...c, label: mutation.name } : c
          )
        );
        layoutRevision += 1;
        return {
          ok: true as const,
          result: { columnId: mutation.columnId, revision: layoutRevision, changeId },
        };
      }
      if (mutation.kind === 'format') {
        commitColumns(
          backendColumns.map(c =>
            c.id === mutation.columnId ? { ...c, format: mutation.settings } : c
          )
        );
        layoutRevision += 1;
        return {
          ok: true as const,
          result: { columnId: mutation.columnId, revision: layoutRevision, changeId: null },
        };
      }
      if (mutation.kind === 'duplicate') {
        const src = backendColumns.find(c => c.id === mutation.columnId)!;
        const dupId = `${src.id}_copy_${changeSeq}`;
        commitColumns([
          ...backendColumns,
          { ...src, id: dupId, label: `${src.label} 副本` },
        ]);
        layoutRevision += 1;
        return { ok: true as const, result: { columnId: dupId, revision: layoutRevision, changeId } };
      }
      if (mutation.kind === 'remove') {
        commitColumns(backendColumns.filter(c => c.id !== mutation.columnId));
        layoutRevision += 1;
        return {
          ok: true as const,
          result: { columnId: mutation.columnId, revision: layoutRevision, changeId },
        };
      }
      layoutRevision += 1;
      return { ok: true as const, result: { columnId: 'c_note', revision: layoutRevision, changeId } };
    }),
  };

  const source: BaseRowWindowSource = {
    layoutTarget: { viewId: 'v_main', expectedLayoutRevision: layoutRevision },
    subscribe: vi.fn(() => () => {}),
    count: vi.fn(async () => rowsStore.length),
    readWindow: vi.fn(async req => {
      if (options?.deferLayoutSync) {
        const liveIds = new Set(backendColumns.map(col => col.id));
        for (const id of req.columnIds) {
          if (!liveIds.has(id)) {
            const err = new Error('此表没有绑定这个字段。');
            readWindowErrors.push(err);
            throw err;
          }
        }
      }
      const start = req.window.kind === 'range' ? req.window.start : 0;
      const limit = req.window.limit;
      const slice = rowsStore.slice(start, start + limit);
      return {
        start,
        rows: slice.map<BaseWindowRow>(r => ({
          rowId: r.rowId,
          version: r.version,
          cells: { ...r.cells },
        })),
        nextCursor: null,
      };
    }),
    locate: vi.fn(async (_req, rowId) => {
      const index = rowsStore.findIndex(r => r.rowId === rowId);
      return index >= 0 ? index : null;
    }),
    writeCell: vi.fn(async req => {
      const target = rowsStore.find(r => r.rowId === req.rowId);
      if (!target) return { ok: false as const, code: 'not_found' as const, message: 'not found' };
      target.cells = { ...target.cells, [req.columnId]: req.value };
      target.version += 1;
      return {
        ok: true as const,
        result: { rowId: target.rowId, columnId: req.columnId, version: target.version },
      };
    }),
    operations: {
      addRow: vi.fn(async () => {
        const next: MutableRow = { rowId: `r_${rowsStore.length + 1}`, version: 1, cells: {} };
        rowsStore.push(next);
        return { ok: true as const, result: { rowId: next.rowId, version: next.version } };
      }),
      moveRow: vi.fn(async req => ({
        ok: true as const,
        result: { rowId: req.rowId, version: req.expectedVersion + 1 },
      })),
      saveViewColumns: vi.fn(async () => ({
        ok: true as const,
        result: { viewId: 'v_main', revision: ++layoutRevision },
      })),
      deleteRow: vi.fn(async req => {
        const idx = rowsStore.findIndex(r => r.rowId === req.rowId);
        if (idx < 0) return { ok: false as const, code: 'not_found', message: 'not found' };
        const [removed] = rowsStore.splice(idx, 1);
        deletedRows.set(removed.rowId, removed);
        return {
          ok: true as const,
          result: { rowId: removed.rowId, version: removed.version + 1 },
        };
      }),
      restoreRows: vi.fn(async req => {
        const restored: Array<{ readonly rowId: string; readonly version: number }> = [];
        for (const itemReq of req.rows) {
          const item = deletedRows.get(itemReq.rowId);
          if (!item) continue;
          deletedRows.delete(itemReq.rowId);
          item.version += 1;
          rowsStore.push(item);
          restored.push({ rowId: item.rowId, version: item.version });
        }
        return { ok: true as const, result: restored };
      }),
      writeCells: vi.fn(async req => {
        const updated: Array<{
          readonly rowId: string;
          readonly columnId: string;
          readonly version: number;
          readonly value: JsonValue;
        }> = [];
        for (const item of req.cells) {
          const target = rowsStore.find(r => r.rowId === item.rowId);
          if (!target) continue;
          target.cells = { ...target.cells, [item.columnId]: item.value };
          target.version += 1;
          updated.push({
            rowId: target.rowId,
            columnId: item.columnId,
            version: target.version,
            value: item.value,
          });
        }
        return { ok: true as const, result: updated };
      }),
    },
    columnOperations,
  };

  const tableRef = shallowRef<BaseGridTableSource>({
    containerId,
    viewId: 'v_main',
    source,
    columnIds: columnsRef.value.map(c => c.id),
  });

  return {
    containerId,
    columnsRef,
    tableRef,
    rowsStore,
    columnMutations,
    readWindowErrors,
    syncDeferredLayout,
  };
}

describe('BaseGrid toolbar in-place batch bar and unified undo stack', () => {
  const cleanups: Array<() => void> = [];

  afterEach(() => {
    while (cleanups.length > 0) cleanups.pop()?.();
    clearTableUndoHistory('tbl_batch_unified_undo');
    document.body.innerHTML = '';
  });

  it('replaces toolbar controls in-place on row check, exits via button or Escape, and floats delete-rows undo', async () => {
    cleanups.push(stubGeometry());
    const harness = createHarness();
    const host = document.createElement('div');
    document.body.appendChild(host);
    cleanups.push(() => host.remove());

    const gridRef = shallowRef<InstanceType<typeof BaseGrid> | null>(null);
    const app = createApp({
      render: () =>
        h('div', { style: { display: 'flex', flexDirection: 'column', height: '560px' } }, [
          h(BaseGridViewToolbar, {
            columns: harness.columnsRef.value,
            visibleColumnIds: harness.columnsRef.value.map(c => c.id),
            showAddRecord: true,
            undoState: gridRef.value?.getUndoState(),
            batchSelection: gridRef.value?.getBatchSelectionState() ?? null,
            onUndo: () => {
              void gridRef.value?.undo();
            },
            onRedo: () => {
              void gridRef.value?.redo();
            },
            'onBatch:edit': () => gridRef.value?.openBatchEditDialog(),
            'onBatch:copy': () => {
              void gridRef.value?.batchCopyCheckedRows();
            },
            'onBatch:delete': () => {
              void gridRef.value?.batchDeleteCheckedRows();
            },
            'onBatch:clear': () => gridRef.value?.clearCheckedRows(),
          }),
          h(BaseGrid, {
            ref: gridRef,
            table: harness.tableRef.value,
            columns: harness.columnsRef.value,
            externalBatchBar: true,
          }),
        ]),
    });
    provideTestLocalization(app);
    app.mount(host);
    cleanups.push(() => app.unmount());
    await flushUi();

    // 初始工具条处于常规模式，网格内无独立批量条
    expect(host.querySelector('[data-toolbar-trigger="filter"]')).not.toBeNull();
    expect(host.querySelector('[data-batch-action-bar="true"]')).toBeNull();
    expect(host.querySelector('.base-grid__batch-bar')).toBeNull();

    // 鼠标勾选第 1 行：工具条原地切换为批量操作，网格内不插入新条
    const row1Checkbox = host.querySelector<HTMLInputElement>(
      '[data-row-select-checkbox="true"][data-row-id="r1"] input[type="checkbox"]'
    )!;
    row1Checkbox.click();
    await flushUi();

    expect(host.querySelector('[data-toolbar-trigger="filter"]')).toBeNull();
    const batchBar = host.querySelector<HTMLElement>('[data-batch-action-bar="true"]');
    expect(batchBar).not.toBeNull();
    expect(batchBar!.textContent).toContain('已选 1 条');
    expect(host.querySelector('.base-grid__batch-bar')).toBeNull();

    // 键盘 Escape 退出批量勾选，工具条恢复常规控件
    host
      .querySelector<HTMLElement>('.base-grid')!
      .dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await flushUi();
    expect(host.querySelector('[data-batch-action-bar="true"]')).toBeNull();
    expect(host.querySelector('[data-toolbar-trigger="filter"]')).not.toBeNull();

    // 再次勾选并点击工具条批量删除 -> 宿主通知出现删记录撤回提示，且网格恢复常规工具条
    host
      .querySelector<HTMLInputElement>(
        '[data-row-select-checkbox="true"][data-row-id="r1"] input[type="checkbox"]'
      )!
      .click();
    await flushUi();
    host.querySelector<HTMLButtonElement>('[data-batch-action-bar="true"] [data-batch-action="delete"]')!.click();
    await flushUi();

    expect(harness.rowsStore).toHaveLength(1);
    expect(showNotice).toHaveBeenCalledTimes(1);
    expect(showNotice.mock.lastCall?.[0]).toContain('已将 1 条记录移入回收站');
    expect(lastNoticeAction().label).toBe('撤销');
    await lastNoticeAction().onClick();
    await flushUi();
    expect(harness.rowsStore.map(row => row.rowId)).toContain('r1');
    expect(gridRef.value?.getPendingRowRestore()).toBeNull();
    expect(gridRef.value?.getUndoState()).toMatchObject({ canUndo: false, canRedo: true });
  });

  it('换表、再次删除和关闭文档后，旧通知都不能撤销其他操作', async () => {
    cleanups.push(stubGeometry());
    const first = createHarness({ containerId: 'table-a' });
    const second = createHarness({ containerId: 'table-b' });
    const active = shallowRef(first);
    const grid = shallowRef<InstanceType<typeof BaseGrid> | null>(null);
    const host = document.createElement('div');
    document.body.appendChild(host);
    cleanups.push(() => host.remove());
    const app = createApp({
      render: () => h(BaseGrid, {
        ref: grid, table: active.value.tableRef.value, columns: active.value.columnsRef.value,
      }),
    });
    provideTestLocalization(app);
    app.mount(host);
    await flushUi();
    await grid.value!.deleteRowAt(0);
    await flushUi();
    const fromFirst = lastNoticeAction();
    active.value = second;
    await flushUi();
    await grid.value!.deleteRowAt(0);
    await flushUi();
    const fromSecond = lastNoticeAction();
    await fromFirst.onClick();
    expect(second.rowsStore.map(row => row.rowId)).toEqual(['r2']);
    expect(first.rowsStore.map(row => row.rowId)).toEqual(['r2']);
    await grid.value!.deleteRowAt(0);
    await flushUi();
    const latest = lastNoticeAction();
    await fromSecond.onClick();
    expect(second.rowsStore).toHaveLength(0);
    app.unmount();
    await latest.onClick();
    expect(second.rowsStore).toHaveLength(0);
  });

  it('routes column mutations through toolbar undo stack, skips delete confirmation, and handles duplicate_column_in_use without deadlocking', async () => {
    cleanups.push(stubGeometry());
    const harness = createHarness({ undoConflictOnSecondUndo: true });
    const host = document.createElement('div');
    document.body.appendChild(host);
    cleanups.push(() => host.remove());

    const gridRef = shallowRef<InstanceType<typeof BaseGrid> | null>(null);
    const app = createApp({
      render: () =>
        h('div', { style: { display: 'flex', flexDirection: 'column', height: '560px' } }, [
          h(BaseGridViewToolbar, {
            columns: harness.columnsRef.value,
            visibleColumnIds: harness.columnsRef.value.map(c => c.id),
            undoState: gridRef.value?.getUndoState(),
            onUndo: () => {
              void gridRef.value?.undo();
            },
            onRedo: () => {
              void gridRef.value?.redo();
            },
          }),
          h(BaseGrid, {
            ref: gridRef,
            table: harness.tableRef.value,
            columns: harness.columnsRef.value,
            externalBatchBar: true,
          }),
        ]),
    });
    provideTestLocalization(app);
    app.mount(host);
    cleanups.push(() => app.unmount());
    await flushUi();

    const openMenu = async (colId: string) => {
      host
        .querySelector<HTMLButtonElement>(
          `.base-grid__header-cell[data-column-id="${colId}"] [data-col-action="menu"]`
        )!
        .click();
      await flushUi();
    };

    // 1. 删除列：无二次确认弹窗，直接执行并只在宿主通知弹“已删除列”撤回提示
    await openMenu('c_note');
    document.querySelector<HTMLElement>('.base-grid__menu-opt--action-delete')!.click();
    await flushUi();

    expect(document.querySelector('[data-column-dialog="remove"]')).toBeNull();
    expect(harness.columnsRef.value.map(c => c.id)).toEqual(['c_title', 'c_words']);
    expect(showNotice.mock.lastCall?.[0]).toContain('已删除列“备注”');
    expect(lastNoticeAction().label).toBe('撤销');
    await lastNoticeAction().onClick();
    await flushUi();
    expect(harness.columnsRef.value.map(c => c.id)).toEqual(['c_title', 'c_words', 'c_note']);
    expect(showNotice).toHaveBeenCalledTimes(1);

    // 2. 重命名列（经统一编辑列对话框，进工具条撤销栈，不弹底部提示）
    gridRef.value?.openEditDialog(harness.columnsRef.value.find(c => c.id === 'c_note')!);
    await flushUi();
    const renameInput = document.querySelector<HTMLInputElement>(
      '[data-column-dialog="edit"] [data-edit-col-name="true"] input, [data-column-dialog="edit"] input[data-edit-col-name="true"]'
    )!;
    renameInput.value = '详细备注';
    renameInput.dispatchEvent(new Event('input', { bubbles: true }));
    await nextTick();
    document.querySelector<HTMLButtonElement>('[data-edit-col-save="true"]')!.click();
    await flushUi();
    expect(harness.columnsRef.value.find(c => c.id === 'c_note')?.label).toBe('详细备注');
    expect(showNotice).toHaveBeenCalledTimes(1);

    // 3. 复制列（随后撤销会命中 duplicate_column_in_use）
    await openMenu('c_note');
    document.querySelector<HTMLElement>('.base-grid__menu-opt--action-duplicate')!.click();
    await flushUi();
    expect(harness.columnsRef.value).toHaveLength(4);
    expect(showNotice).toHaveBeenCalledTimes(1);

    // 4. 点击工具条撤销按钮：命中 duplicate_column_in_use，明确报错误浮层，且不卡死撤销栈
    const toolbarUndoBtn = host.querySelector<HTMLButtonElement>('[data-toolbar-trigger="undo"]')!;
    expect(toolbarUndoBtn.disabled).toBe(false);
    toolbarUndoBtn.click();
    await flushUi();
    expect(showNotice.mock.lastCall?.[0]).toContain(
      duplicateColumnInUseMessage
    );

    // 5. 继续按键盘 Ctrl+Z 撤销前一步重命名，验证撤销栈未卡死
    host
      .querySelector<HTMLElement>('.base-grid')!
      .dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true }));
    await flushUi();
    expect(harness.columnsRef.value.find(c => c.id === 'c_note')?.label).toBe('备注');
  });

  it('宿主布局异步重载期间删除列或撤销复制列时，readWindow 不请求已移除列并保留底部撤回浮层', async () => {
    cleanups.push(stubGeometry());
    const containerId = 'tbl_async_col_remove';
    clearTableUndoHistory(containerId);
    const harness = createHarness({ containerId, deferLayoutSync: true });

    const host = document.createElement('div');
    document.body.appendChild(host);
    cleanups.push(() => host.remove());
    cleanups.push(() => clearTableUndoHistory(containerId));

    const gridRef = ref<InstanceType<typeof BaseGrid> | null>(null);
    const app = createApp({
      setup: () => () =>
        h('div', [
          h(BaseGridViewToolbar, {
            columns: harness.columnsRef.value,
            undoState: gridRef.value?.getUndoState(),
            onUndo: () => {
              void gridRef.value?.undo();
            },
            onRedo: () => {
              void gridRef.value?.redo();
            },
          }),
          h(BaseGrid, {
            ref: gridRef,
            table: harness.tableRef.value,
            columns: harness.columnsRef.value,
            externalBatchBar: true,
          }),
        ]),
    });
    provideTestLocalization(app);
    app.mount(host);
    cleanups.push(() => app.unmount());
    await flushUi();

    // 1. 删除列：布局未同步前立即触发刷新，readWindow 不得携带已删除列 c_note
    host
      .querySelector<HTMLButtonElement>(
        '.base-grid__header-cell[data-column-id="c_note"] [data-col-action="menu"]'
      )!
      .click();
    await flushUi();
    document.querySelector<HTMLElement>('.base-grid__menu-opt--action-delete')!.click();
    await flushUi();

    expect(harness.readWindowErrors).toHaveLength(0);
    const undoDeletion = lastNoticeAction();
    expect(
      host.querySelector<HTMLButtonElement>('[data-toolbar-trigger="undo"]')!.disabled
    ).toBe(false);

    // 异步布局推送到达后，不重复发送删除通知，原操作仍可用
    harness.syncDeferredLayout();
    await flushUi();
    expect(harness.columnsRef.value.map(c => c.id)).toEqual(['c_title', 'c_words']);
    expect(showNotice).toHaveBeenCalledTimes(1);
    await undoDeletion.onClick();
    await flushUi();
    harness.syncDeferredLayout();
    await flushUi();
    expect(harness.columnsRef.value.map(c => c.id)).toEqual(['c_title', 'c_words', 'c_note']);
    expect(harness.readWindowErrors).toHaveLength(0);

    // 2. 复制列并完成布局同步，随后点击工具条撤销（延迟同步）：readWindow 不得请求已删副本列
    host
      .querySelector<HTMLButtonElement>(
        '.base-grid__header-cell[data-column-id="c_note"] [data-col-action="menu"]'
      )!
      .click();
    await flushUi();
    document.querySelector<HTMLElement>('.base-grid__menu-opt--action-duplicate')!.click();
    await flushUi();
    harness.syncDeferredLayout();
    await flushUi();
    expect(harness.columnsRef.value).toHaveLength(4);

    host.querySelector<HTMLButtonElement>('[data-toolbar-trigger="undo"]')!.click();
    await flushUi();
    expect(harness.readWindowErrors).toHaveLength(0);
    harness.syncDeferredLayout();
    await flushUi();
    expect(harness.columnsRef.value).toHaveLength(3);
    expect(harness.readWindowErrors).toHaveLength(0);
  });
});

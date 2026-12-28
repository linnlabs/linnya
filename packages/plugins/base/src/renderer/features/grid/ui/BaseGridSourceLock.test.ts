// @vitest-environment jsdom
import '../../../shared/testkit/workspaceNotifications';
import { SHARED_COMPONENT_LOCALIZATION_PORT_KEY } from '@linnya/renderer-ui/localization';
import type {
  BaseColumnMutation,
  BaseColumnOperations,
  BaseRowWindowSource,
  BaseWindowRow,
} from '@plugin/base/shared';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createApp, h, nextTick, ref, shallowRef } from 'vue';
import type { BaseGridColumn, BaseGridTableSource } from '../definitions/gridTypes';
import { clearTableUndoHistory } from '../orchestration/useTableUndoHistory';
import BaseGrid from './BaseGrid.vue';

beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() });
});
afterAll(() => {
  Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView');
});

function provideTestLocalization(app: ReturnType<typeof createApp>): void {
  app.provide(SHARED_COMPONENT_LOCALIZATION_PORT_KEY, {
    message: (_key: string, fallback: string) => fallback,
  });
}

function stubGeometry(width = 1200, height = 420) {
  const spies = [
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(width),
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(height),
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(width),
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(height),
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: HTMLElement
    ) {
      return {
        x: 0,
        y: 0,
        top: 0,
        left: 0,
        right: 160,
        bottom: 32,
        width: 160,
        height: 32,
        toJSON: () => ({}),
      };
    }),
  ];
  return () => {
    for (const spy of spies) spy.mockRestore();
  };
}

async function flushUi(): Promise<void> {
  await nextTick();
  await new Promise(resolve => setTimeout(resolve, 25));
  await nextTick();
}

function findDialogButton(text: string): HTMLButtonElement | undefined {
  return Array.from(document.body.querySelectorAll<HTMLButtonElement>('.alert-dialog-footer button')).find(
    button => button.textContent?.trim() === text
  );
}

function createSourceLockHarness() {
  const mutations: BaseColumnMutation[] = [];
  const writeCellCalls: Array<{ rowId: string; columnId: string; value: unknown }> = [];
  const writeCellsCalls: Array<readonly { rowId: string; columnId: string; value: unknown }[]> = [];
  const openCellEvents: Array<{ rowId: string; columnId: string }> = [];
  const managedSources: string[] = [];
  const copiedPayloads: string[] = [];
  let layoutRevision = 1;

  const columnsRef = ref<BaseGridColumn[]>([
    {
      id: 'c_sku',
      label: '商品编号',
      type: 'text',
      width: 160,
      tagId: 'tag_inv',
      ingestSource: {
        sourceId: 'src_wms',
        sourceLabel: '仓库同步',
        locked: true,
        active: true,
      },
    },
    {
      id: 'c_stock',
      label: '实时库存',
      type: 'number',
      width: 140,
      tagId: 'tag_inv',
      agentLock: 'setting',
      ingestSource: {
        sourceId: 'src_wms',
        sourceLabel: '仓库同步',
        locked: true,
        active: true,
      },
    },
    {
      id: 'c_synced',
      label: '已同步',
      type: 'checkbox',
      width: 110,
      tagId: 'tag_inv',
      ingestSource: {
        sourceId: 'src_wms',
        sourceLabel: '仓库同步',
        locked: true,
        active: true,
      },
    },
    {
      id: 'c_rating',
      label: '评级',
      type: 'rating',
      width: 140,
      tagId: 'tag_inv',
      ingestSource: {
        sourceId: 'src_wms',
        sourceLabel: '仓库同步',
        locked: true,
        active: true,
      },
    },
    {
      id: 'c_note',
      label: '备注',
      type: 'text',
      width: 160,
      tagId: 'tag_inv',
    },
  ]);

  const rows: BaseWindowRow[] = [
    {
      rowId: 'r0',
      version: 1,
      cells: {
        c_sku: 'SKU-01',
        c_stock: 42,
        c_synced: true,
        c_rating: 3,
        c_note: '常备货',
      },
    },
  ];

  const columnOperations: BaseColumnOperations = {
    createMany: async () => ({ ok: false, code: 'unsupported', message: 'unsupported' }),
    listTags: async () => [{ id: 'tag_inv', name: '库存表' }],
    previewType: async req => ({
      ok: true,
      result: {
        expectedLayoutRevision: layoutRevision,
        definitionRevision: 1,
        impactKey: `${req.columnId}:${req.type}`,
        type: req.type,
        affected: 1,
        cleared: 0,
        samples: [],
      },
    }),
    async apply(req) {
      mutations.push(req);
      if (req.kind === 'ingestLock') {
        layoutRevision += 1;
        columnsRef.value = columnsRef.value.map(col =>
          col.id === req.columnId && col.ingestSource
            ? {
                ...col,
                ingestSource: {
                  ...col.ingestSource,
                  locked: req.locked,
                  active: req.locked,
                },
              }
            : col
        );
        return {
          ok: true,
          result: { columnId: req.columnId, revision: layoutRevision, changeId: null },
        };
      }
      if (req.kind === 'agentAccess') {
        layoutRevision += 1;
        columnsRef.value = columnsRef.value.map(col => {
          if (col.id !== req.columnId) return col;
          if (req.agentEditable) {
            const rest = { ...col };
            delete rest.agentLock;
            return rest;
          }
          return { ...col, agentLock: 'setting' as const };
        });
        return {
          ok: true,
          result: { columnId: req.columnId, revision: layoutRevision, changeId: null },
        };
      }
      return { ok: false, code: 'unsupported', message: 'unsupported' };
    },
  };

  const source: BaseRowWindowSource = {
    layoutTarget: { viewId: 'v_main', expectedLayoutRevision: layoutRevision },
    columnOperations,
    operations: {
      addRow: async () => ({ ok: false, code: 'unsupported', message: 'unsupported' }),
      deleteRow: async () => ({ ok: false, code: 'unsupported', message: 'unsupported' }),
      moveRow: async () => ({ ok: false, code: 'unsupported', message: 'unsupported' }),
      saveViewColumns: async () => ({
        ok: true,
        result: { viewId: 'v_main', revision: layoutRevision },
      }),
      async writeCells(request) {
        writeCellsCalls.push(request.cells);
        const lockedCell = request.cells.find(cell => {
          const col = columnsRef.value.find(c => c.id === cell.columnId);
          return col?.ingestSource?.active === true;
        });
        if (lockedCell) {
          const col = columnsRef.value.find(c => c.id === lockedCell.columnId);
          return {
            ok: false,
            code: 'source_column_locked',
            message: `列「${col?.label ?? lockedCell.columnId}」已由自动录入来源「仓库同步（src_wms）」锁定，禁止直接修改。请先在列设置中解锁后再修改。`,
            cells: request.cells.map(cell => ({
              rowId: cell.rowId,
              columnId: cell.columnId,
              code: cell.columnId === lockedCell.columnId ? 'source_column_locked' : 'rolled_back',
            })),
          };
        }
        return {
          ok: true,
          result: request.cells.map(cell => ({
            rowId: cell.rowId,
            columnId: cell.columnId,
            version: cell.expectedVersion + 1,
            value: cell.value,
          })),
        };
      },
    },
    readWindow: async () => ({ start: 0, rows, nextCursor: null }),
    count: async () => rows.length,
    locate: async (_q, rowId) => rows.findIndex(r => r.rowId === rowId),
    subscribe: () => () => {},
    async writeCell(req) {
      writeCellCalls.push({ rowId: req.rowId, columnId: req.columnId, value: req.value });
      return {
        ok: true,
        result: { rowId: req.rowId, columnId: req.columnId, version: req.expectedVersion + 1 },
      };
    },
  };

  const tableRef = ref<BaseGridTableSource>({
    source,
    containerId: 'tbl_source_lock',
    viewId: 'v_main',
    columnIds: columnsRef.value.map(c => c.id),
    sorts: [],
  });

  return {
    columnsRef,
    tableRef,
    mutations,
    writeCellCalls,
    writeCellsCalls,
    openCellEvents,
    managedSources,
    copiedPayloads,
  };
}

describe('BaseGrid 数据来源列锁交互与菜单/对话框合同', () => {
  const cleanups: (() => void)[] = [];

  afterEach(() => {
    while (cleanups.length > 0) cleanups.pop()?.();
    clearTableUndoHistory('tbl_source_lock');
  });

  it('在冻结列和普通列头独立渲染 LockIcon，普通锁定格单击仅选中复制，双击/键盘与 checkbox/rating 单击写尝试触发解锁确认', async () => {
    cleanups.push(stubGeometry());
    const harness = createSourceLockHarness();
    const host = document.createElement('div');
    document.body.appendChild(host);
    cleanups.push(() => host.remove());

    const gridRef = shallowRef<InstanceType<typeof BaseGrid> | null>(null);
    const app = createApp({
      render: () =>
        h(BaseGrid, {
          ref: gridRef,
          table: harness.tableRef.value,
          columns: harness.columnsRef.value,
          frozenColumnCount: 1,
          clipboardWriter: async payload => {
            harness.copiedPayloads.push(payload.text);
          },
          onOpenCell: (rowId: string, columnId: string) => {
            harness.openCellEvents.push({ rowId, columnId });
          },
          onManageIngestSource: (sourceId: string) => {
            harness.managedSources.push(sourceId);
          },
        }),
    });
    provideTestLocalization(app);
    app.mount(host);
    cleanups.push(() => app.unmount());
    await flushUi();

    // 1. 冻结列（c_sku）与普通列（c_stock）均显示独立 LockIcon；agentLock 与 source lock 互不混用。
    const skuHeader = host.querySelector<HTMLElement>('.base-grid__header-cell[data-column-id="c_sku"]');
    const skuLock = skuHeader?.querySelector<HTMLElement>('[data-source-locked="true"]');
    expect(skuHeader?.getAttribute('data-frozen')).toBe('true');
    expect(skuLock?.getAttribute('tabindex')).toBe('0');
    expect(skuLock?.getAttribute('data-linnya-tooltip')).toContain('仓库同步');
    expect(skuHeader?.querySelector('[data-header-agent-lock]')).toBeNull();

    const stockHeader = host.querySelector<HTMLElement>(
      '.base-grid__header-cell[data-column-id="c_stock"]'
    );
    const stockSourceLock = stockHeader?.querySelector<HTMLElement>('[data-source-locked="true"]');
    const stockAgentLock = stockHeader?.querySelector<HTMLElement>('[data-header-agent-lock="setting"]');
    expect(stockSourceLock).not.toBeNull();
    expect(stockAgentLock).not.toBeNull();
    expect(stockSourceLock).not.toBe(stockAgentLock);

    // 2. 单击普通锁定格仅选中并允许复制，发出 open-cell 但不弹解锁提示。
    const stockCell = host.querySelector<HTMLElement>(
      '.base-grid__cell[data-row-index="0"][data-column-id="c_stock"]'
    );
    expect(stockCell).not.toBeNull();
    stockCell?.dispatchEvent(new MouseEvent('mousedown', { button: 0, bubbles: true, cancelable: true }));
    await flushUi();

    expect(harness.openCellEvents).toEqual([{ rowId: 'r0', columnId: 'c_stock' }]);
    expect(document.body.querySelector('.alert-dialog-content')).toBeNull();
    expect(gridRef.value?.getEditSession()).toBeNull();

    await gridRef.value?.copySelection();
    expect(harness.copiedPayloads).toEqual(['42']);

    // 3. 键盘 Enter / F2 / 直接键入均触发解锁确认而不打开编辑器。
    const viewport = host.querySelector<HTMLElement>('.base-grid__viewport');
    viewport?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    await flushUi();
    expect(document.body.querySelector('.alert-dialog-message')?.textContent).toContain('解锁对整列生效');
    expect(gridRef.value?.getEditSession()).toBeNull();
    findDialogButton('保持锁定')?.click();
    await flushUi();
    expect(document.body.querySelector('.alert-dialog-content')).toBeNull();

    viewport?.dispatchEvent(new KeyboardEvent('keydown', { key: '5', bubbles: true, cancelable: true }));
    await flushUi();
    expect(findDialogButton('解锁此列')).toBeDefined();
    findDialogButton('保持锁定')?.click();
    await flushUi();

    // 4. 双击普通锁定格触发解锁确认。
    stockCell?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true }));
    await flushUi();
    expect(findDialogButton('解锁此列')).toBeDefined();
    findDialogButton('保持锁定')?.click();
    await flushUi();

    // 5. checkbox 与 rating 单击写尝试立即触发解锁确认且不写值。
    const checkboxToggle = host.querySelector<HTMLElement>(
      '.base-grid__cell[data-row-index="0"][data-column-id="c_synced"] [data-checkbox-toggle="true"]'
    );
    checkboxToggle?.dispatchEvent(new MouseEvent('mousedown', { button: 0, bubbles: true, cancelable: true }));
    await flushUi();
    expect(harness.writeCellCalls).toHaveLength(0);
    expect(findDialogButton('解锁此列')).toBeDefined();
    findDialogButton('保持锁定')?.click();
    await flushUi();

    const ratingStar = host.querySelector<HTMLElement>(
      '.base-grid__cell[data-row-index="0"][data-column-id="c_rating"] [data-rating-star="4"]'
    );
    ratingStar?.dispatchEvent(
      new MouseEvent('mousedown', { button: 0, detail: 1, bubbles: true, cancelable: true })
    );
    await flushUi();
    expect(harness.writeCellCalls).toHaveLength(0);
    expect(findDialogButton('解锁此列')).toBeDefined();
    findDialogButton('保持锁定')?.click();
    await flushUi();

    // 6. 批量粘贴到锁定列交由插件后端返回真实 source_column_locked 错误。
    stockCell?.dispatchEvent(new MouseEvent('mousedown', { button: 0, bubbles: true, cancelable: true }));
    await flushUi();
    await gridRef.value?.pasteClipboardData({ text: '88' });
    await flushUi();
    expect(harness.writeCellsCalls).toHaveLength(1);
    expect(gridRef.value?.getPasteState().summaryMessage).toContain('仓库同步');

    // 7. 确认解锁后提交 columnOperations.ingestLock(false)，解锁后锁图标消失且允许编辑。
    stockCell?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true }));
    await flushUi();
    findDialogButton('解锁此列')?.click();
    await flushUi();

    expect(harness.mutations).toContainEqual(
      expect.objectContaining({
        kind: 'ingestLock',
        columnId: 'c_stock',
        locked: false,
      })
    );
    expect(stockHeader?.querySelector('[data-source-locked="true"]')).toBeNull();
  });

  it('列菜单仅在绑定列展示数据来源子菜单、解锁后保留入口，编辑列对话框并入数据来源与独立锁定修改', async () => {
    cleanups.push(stubGeometry());
    const harness = createSourceLockHarness();
    const host = document.createElement('div');
    document.body.appendChild(host);
    cleanups.push(() => host.remove());

    const gridRef = shallowRef<InstanceType<typeof BaseGrid> | null>(null);
    const app = createApp({
      render: () =>
        h(BaseGrid, {
          ref: gridRef,
          table: harness.tableRef.value,
          columns: harness.columnsRef.value,
          frozenColumnCount: 1,
          onManageIngestSource: (sourceId: string) => {
            harness.managedSources.push(sourceId);
          },
        }),
    });
    provideTestLocalization(app);
    app.mount(host);
    cleanups.push(() => app.unmount());
    await flushUi();

    const activeMenuPanel = () =>
      document.querySelector<HTMLElement>(
        '[data-column-menu-panel="true"]:not(.linnya-dropdown-leave-active)'
      );

    // 1. 未绑定列（c_note）列菜单没有“数据来源”子菜单。
    const noteTrigger = host.querySelector<HTMLButtonElement>(
      '.base-grid__header-cell[data-column-id="c_note"] [data-col-action="menu"]'
    );
    noteTrigger?.click();
    await flushUi();
    expect(activeMenuPanel()?.querySelector('.base-grid__menu-opt--column-source')).toBeNull();

    // 2. 绑定列（c_stock）列菜单包含“数据来源”子菜单；点击“管理数据来源”直达该来源。
    const stockTrigger = host.querySelector<HTMLButtonElement>(
      '.base-grid__header-cell[data-column-id="c_stock"] [data-col-action="menu"]'
    );
    stockTrigger?.click();
    await flushUi();
    const sourceSubmenuTrigger = activeMenuPanel()?.querySelector<HTMLElement>(
      '.base-grid__menu-opt--column-source'
    );
    expect(sourceSubmenuTrigger).not.toBeNull();
    sourceSubmenuTrigger?.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true }));
    await flushUi();

    const manageItem = document.body.querySelector<HTMLElement>('.base-grid__menu-opt--manage-source');
    expect(manageItem?.textContent).toContain('仓库同步');
    manageItem?.click();
    await flushUi();
    expect(harness.managedSources).toEqual(['src_wms']);

    // 3. 列菜单中取消勾选“锁定修改”需确认；解锁后列菜单仍保留“数据来源”子菜单，重新勾选直接生效。
    stockTrigger?.click();
    await flushUi();
    activeMenuPanel()
      ?.querySelector<HTMLElement>('.base-grid__menu-opt--column-source')
      ?.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true }));
    await flushUi();
    document.body.querySelector<HTMLElement>('.base-grid__menu-opt--lock-source')?.click();
    await flushUi();
    expect(findDialogButton('解锁此列')).toBeDefined();
    findDialogButton('解锁此列')?.click();
    await flushUi();

    expect(harness.mutations[harness.mutations.length - 1]).toMatchObject({
      kind: 'ingestLock',
      columnId: 'c_stock',
      locked: false,
    });

    stockTrigger?.click();
    await flushUi();
    const keptSubmenu = activeMenuPanel()?.querySelector<HTMLElement>(
      '.base-grid__menu-opt--column-source'
    );
    expect(keptSubmenu).not.toBeNull();
    keptSubmenu?.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true }));
    await flushUi();
    document.body.querySelector<HTMLElement>('.base-grid__menu-opt--lock-source')?.click();
    await flushUi();
    expect(document.body.querySelector('.alert-dialog-content')).toBeNull();
    expect(harness.mutations[harness.mutations.length - 1]).toMatchObject({
      kind: 'ingestLock',
      columnId: 'c_stock',
      locked: true,
    });

    // 4. 编辑列对话框同时展示允许 Agent 编辑、数据来源与独立的锁定修改开关，保存提交 ingestLock。
    const stockColumn = harness.columnsRef.value.find(col => col.id === 'c_stock');
    expect(stockColumn).toBeDefined();
    if (stockColumn) gridRef.value?.openEditDialog(stockColumn);
    await flushUi();

    const dialog = document.body.querySelector<HTMLElement>('[data-column-dialog="edit"]');
    expect(dialog?.querySelector('[data-edit-col-source-info="true"]')?.textContent).toContain(
      '仓库同步'
    );
    expect(dialog?.querySelector('[data-edit-col-agent-editable="true"]')).not.toBeNull();
    const sourceLockSwitch = dialog?.querySelector<HTMLElement>('[data-edit-col-source-lock="true"]');
    expect(sourceLockSwitch).not.toBeNull();
    sourceLockSwitch?.click();
    await flushUi();

    document.body.querySelector<HTMLButtonElement>('[data-edit-col-save="true"]')?.click();
    await flushUi();

    expect(harness.mutations[harness.mutations.length - 1]).toMatchObject({
      kind: 'ingestLock',
      columnId: 'c_stock',
      locked: false,
    });
  });
});

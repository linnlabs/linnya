// @vitest-environment jsdom
import { showNotice } from '../../../shared/testkit/workspaceNotifications';
import { duplicateColumnInUseMessage } from '../../../../shared/features/columnManagement/messages';
import { SHARED_COMPONENT_LOCALIZATION_PORT_KEY } from '@linnya/renderer-ui/localization';
import type {
  BaseColumnMutation,
  BaseColumnOperations,
  BaseRowWindowSource,
  BaseSort,
  BaseViewOrder,
  BaseWindowRow,
} from '@plugin/base/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp, h, nextTick, ref, shallowRef } from 'vue';
import type { BaseGridColumn, BaseGridTableSource } from '../definitions/gridTypes';
import { clearTableUndoHistory } from '../orchestration/useTableUndoHistory';
import BaseGrid from './BaseGrid.vue';

function provideTestLocalization(app: ReturnType<typeof createApp>): void {
  app.provide(SHARED_COMPONENT_LOCALIZATION_PORT_KEY, {
    message: (_key: string, fallback: string) => fallback,
  });
}

function stubGeometry(width = 960, height = 420) {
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

function createHeaderMenuHarness(opts?: { readonly undoConflict?: boolean }) {
  const mutations: BaseColumnMutation[] = [];
  const savedLayouts: Array<readonly { readonly columnId: string; readonly width?: number }[]> = [];
  let layoutRevision = 1;
  let seq = 0;

  const columnsRef = ref<BaseGridColumn[]>([
    { id: 'c_title', label: '标题', type: 'text', width: 180, tagId: 'tag_1' },
    { id: 'c_words', label: '字数', type: 'number', width: 120, tagId: 'tag_1' },
    { id: 'c_due', label: '截稿', type: 'date', width: 140, tagId: 'tag_1' },
    { id: 'c_note', label: '备注', type: 'text', width: 160, tagId: 'tag_1' },
  ]);

  const rows: readonly BaseWindowRow[] = [
    {
      rowId: 'r0',
      version: 1,
      cells: { c_title: '老街坊', c_words: 3200, c_due: '2026-12-12', c_note: '补受访者' },
    },
    {
      rowId: 'r1',
      version: 1,
      cells: { c_title: '书店十年', c_words: 1800, c_due: '2026-12-20', c_note: '初稿完成' },
    },
  ];

  const columnOperations: BaseColumnOperations = {
    createMany: async () => ({ ok: false, code: 'unsupported', message: '此数据源不支持批量建列。' }),
    listTags: async () => [{ id: 'tag_1', name: '主表' }],
    previewType: async req => ({
      ok: true,
      result: {
        expectedLayoutRevision: layoutRevision,
        definitionRevision: 1,
        impactKey: `${req.columnId}:${req.type}`,
        type: req.type,
        affected: 2,
        cleared: 0,
        samples: [],
      },
    }),
    async apply(req) {
      mutations.push(req);
      if (req.kind === 'undo') {
        if (opts?.undoConflict) {
          return {
            ok: false,
            code: 'duplicate_column_in_use',
            message: 'Another view uses this copy.',
          };
        }
        layoutRevision += 1;
        columnsRef.value = columnsRef.value.filter(col => !col.id.startsWith('c_dup_'));
        return { ok: true, result: { columnId: 'c_title', revision: layoutRevision, changeId: null } };
      }
      if (req.kind === 'create') {
        layoutRevision += 1;
        const newId = `c_new_${++seq}`;
        const created: BaseGridColumn = {
          id: newId,
          label: req.name,
          type: req.type,
          width: 140,
          tagId: 'tag_1',
        };
        if (req.placement) {
          const idx = columnsRef.value.findIndex(col => col.id === req.placement!.anchorColumnId);
          const pos = idx >= 0 ? idx + (req.placement.side === 'right' ? 1 : 0) : columnsRef.value.length;
          columnsRef.value = [
            ...columnsRef.value.slice(0, pos),
            created,
            ...columnsRef.value.slice(pos),
          ];
        } else {
          columnsRef.value = [...columnsRef.value, created];
        }
        return { ok: true, result: { columnId: newId, revision: layoutRevision, changeId: null } };
      }
      if (req.kind === 'duplicate') {
        layoutRevision += 1;
        const origIdx = columnsRef.value.findIndex(col => col.id === req.columnId);
        const orig = columnsRef.value[origIdx];
        const dupId = `c_dup_${++seq}`;
        const dup: BaseGridColumn = {
          id: dupId,
          label: `${orig?.label ?? req.columnId} 副本`,
          type: orig?.type ?? 'text',
          width: orig?.width ?? 140,
          tagId: 'tag_1',
        };
        const pos = origIdx >= 0 ? origIdx + 1 : columnsRef.value.length;
        columnsRef.value = [
          ...columnsRef.value.slice(0, pos),
          dup,
          ...columnsRef.value.slice(pos),
        ];
        return {
          ok: true,
          result: { columnId: dupId, revision: layoutRevision, changeId: `chg_dup_${seq}` },
        };
      }
      if (req.kind === 'rename') {
        layoutRevision += 1;
        columnsRef.value = columnsRef.value.map(col =>
          col.id === req.columnId ? { ...col, label: req.name } : col
        );
        return {
          ok: true,
          result: { columnId: req.columnId, revision: layoutRevision, changeId: `chg_ren_${++seq}` },
        };
      }
      layoutRevision += 1;
      return {
        ok: true,
        result: { columnId: req.columnId, revision: layoutRevision, changeId: `chg_${++seq}` },
      };
    },
  };

  const source: BaseRowWindowSource = {
    layoutTarget: { viewId: 'v_main', expectedLayoutRevision: 1 },
    columnOperations,
    operations: {
      addRow: async () => ({ ok: true, result: { rowId: 'r_new', version: 1 } }),
      deleteRow: async req => ({ ok: true, result: { rowId: req.rowId, version: 2 } }),
      moveRow: async req => ({ ok: true, result: { rowId: req.rowId, version: 2 } }),
      writeCells: async () => ({ ok: true, result: [] }),
      saveViewColumns: async req => {
        savedLayouts.push(req.visibleColumns);
        layoutRevision += 1;
        const byId = new Map(columnsRef.value.map(col => [col.id, col] as const));
        columnsRef.value = req.visibleColumns
          .map(slot => byId.get(slot.columnId))
          .filter((col): col is BaseGridColumn => Boolean(col));
        return { ok: true, result: { viewId: 'v_main', revision: layoutRevision } };
      },
    },
    generation: {
      configure: async () => ({ revision: ++layoutRevision }),
      submit: async () => ({ status: 'cancelled' }),
      resume: async () => ({ status: 'cancelled' }),
      retry: async () => ({ status: 'cancelled' }),
      progress: async () => ({ state: 'finished', inFlightCount: 0, items: [] }),
      stop: async () => {},
      cancelItem: async () => {},
      release: async () => {},
      stale: async () => ({ rows: [], nextOffset: null }),
    },
    readWindow: async () => ({ start: 0, rows, nextCursor: null }),
    count: async () => rows.length,
    locate: async (_q, rowId) => rows.findIndex(r => r.rowId === rowId),
    subscribe: () => () => {},
    writeCell: async req => ({
      ok: true,
      result: { rowId: req.rowId, columnId: req.columnId, version: req.expectedVersion + 1 },
    }),
  };

  const sortsRef = ref<readonly BaseSort[]>([]);
  const frozenCountRef = ref<number>(1);
  const tableRef = ref<BaseGridTableSource>({
    source,
    containerId: 'tbl_b2',
    viewId: 'v_main',
    columnIds: columnsRef.value.map(c => c.id),
    sorts: [],
  });

  return { columnsRef, sortsRef, frozenCountRef, tableRef, mutations, savedLayouts };
}

describe('BaseGrid column header hover/click/sort, CustomSelect menu, insert, duplicate & freeze', () => {
  const cleanups: (() => void)[] = [];

  afterEach(() => {
    while (cleanups.length > 0) cleanups.pop()?.();
    clearTableUndoHistory('tbl_b2');
  });

  it('supports header click menu, sort indicator icon, submenu keyboard/mouse, left/right insert with indicator line, duplicate+undo, and freeze/unfreeze', async () => {
    cleanups.push(stubGeometry());
    const harness = createHeaderMenuHarness();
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
          frozenColumnCount: harness.frozenCountRef.value,
          'onUpdate:order': (order: BaseViewOrder) => {
            harness.sortsRef.value = order.sorts;
            harness.tableRef.value = { ...harness.tableRef.value, sorts: order.sorts };
          },
          'onUpdate:frozenColumnCount': (count: number) => {
            harness.frozenCountRef.value = count;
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

    // 1. 点击“字数”列头整格打开列菜单，列头进入 menu-open 状态，菜单项不带图标
    const wordsHeader = host.querySelector<HTMLElement>(
      '.base-grid__header-cell[data-column-id="c_words"]'
    )!;
    wordsHeader.dispatchEvent(new MouseEvent('mousedown', { button: 0, clientX: 20, clientY: 16, bubbles: true }));
    window.dispatchEvent(new MouseEvent('mouseup', { button: 0, clientX: 20, clientY: 16, bubbles: true }));
    await flushUi();

    expect(wordsHeader.getAttribute('data-menu-open')).toBe('true');
    const menuPanel = activeMenuPanel()!;
    expect(menuPanel).not.toBeNull();
    expect(menuPanel.querySelectorAll('.option-icon')).toHaveLength(0);
    // 数字列的值交给模型没有意义，菜单里没有“根据此列生成”。
    expect(menuPanel.querySelector('.base-grid__menu-opt--gen-submenu')).toBeNull();

    // 点击“升序” -> 列头出现 12px ArrowSortIcon（up）
    menuPanel.querySelector<HTMLElement>('.base-grid__menu-opt--query-sortAsc')!.click();
    await flushUi();
    expect(harness.sortsRef.value).toEqual([{ columnId: 'c_words', direction: 'asc' }]);
    const sortIcon = wordsHeader.querySelector<SVGElement>('[data-header-sort="asc"]');
    expect(sortIcon).not.toBeNull();
    expect(sortIcon?.getAttribute('data-icon')).toBe('arrow-sort');
    expect(sortIcon?.getAttribute('data-state')).toBe('up');

    // 2. 键盘打开“备注”文字列菜单（ArrowDown on chevron trigger），右键展开“根据此列生成”子菜单，Esc 关闭并归还焦点
    const dueHeader = host.querySelector<HTMLElement>(
      '.base-grid__header-cell[data-column-id="c_due"]'
    )!;
    const dueTrigger = host.querySelector<HTMLButtonElement>(
      '.base-grid__header-cell[data-column-id="c_due"] [data-col-action="menu"]'
    )!;
    const noteHeader = host.querySelector<HTMLElement>(
      '.base-grid__header-cell[data-column-id="c_note"]'
    )!;
    const noteTrigger = host.querySelector<HTMLButtonElement>(
      '.base-grid__header-cell[data-column-id="c_note"] [data-col-action="menu"]'
    )!;
    noteTrigger.focus();
    noteTrigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
    await flushUi();
    const genSubmenuParent = activeMenuPanel()!.querySelector<HTMLButtonElement>(
      '.base-grid__menu-opt--gen-submenu'
    )!;
    expect(genSubmenuParent).not.toBeNull();
    genSubmenuParent.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true })
    );
    await flushUi();
    expect(activeMenuPanel()!.querySelector('.base-grid__menu-opt--gen-createText')?.textContent?.trim()).toBe('文字');
    expect(activeMenuPanel()!.querySelector('.base-grid__menu-opt--gen-createImage')?.textContent?.trim()).toBe('图片');

    // 按 Escape 关闭菜单并归还焦点给列头按钮
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await flushUi();
    expect(noteHeader.getAttribute('data-menu-open')).toBeNull();
    expect(activeMenuPanel()).toBeNull();
    expect(document.activeElement).toBe(noteTrigger);

    // 3. 左侧插入：打开“截稿”列菜单 -> 点击“左侧插入” -> 出现强调色竖线与新建列弹层 -> 提交带 placement
    dueTrigger.click();
    await flushUi();
    activeMenuPanel()!.querySelector<HTMLElement>('.base-grid__menu-opt--action-insertLeft')!.click();
    await flushUi();

    const dueCell0 = host.querySelector<HTMLElement>(
      '.base-grid__cell[data-row-index="0"][data-column-id="c_due"]'
    )!;
    expect(dueHeader.getAttribute('data-insert-side')).toBe('left');
    expect(dueCell0.getAttribute('data-insert-side')).toBe('left');
    expect(document.querySelector('[data-new-col-insert-hint="true"]')?.textContent?.trim()).toBe(
      '插入到“截稿”左侧'
    );

    const colNameInput = document.querySelector<HTMLInputElement>(
      '[data-new-column-popover="true"] input[data-create-col-name="true"], [data-new-column-popover="true"] [data-create-col-name="true"] input'
    )!;
    colNameInput.value = '渠道';
    colNameInput.dispatchEvent(new Event('input', { bubbles: true }));
    await nextTick();
    document.querySelector<HTMLButtonElement>('[data-new-column-popover="true"] [data-create-col-submit="true"]')!.click();
    await flushUi();

    expect(harness.mutations.some(m => m.kind === 'create' && m.placement?.anchorColumnId === 'c_due' && m.placement?.side === 'left')).toBe(true);
    expect(harness.columnsRef.value.map(c => c.label)).toEqual(['标题', '字数', '渠道', '截稿', '备注']);
    expect(dueHeader.getAttribute('data-insert-side')).toBeNull();

    // 4. 复制列 + 整列撤回
    noteTrigger.click();
    await flushUi();
    activeMenuPanel()!.querySelector<HTMLElement>('.base-grid__menu-opt--action-duplicate')!.click();
    await flushUi();

    expect(
      harness.mutations.some(
        m => m.kind === 'duplicate' && m.columnId === 'c_note' && m.viewId === 'v_main'
      )
    ).toBe(true);
    expect(harness.columnsRef.value.map(c => c.label)).toEqual([
      '标题',
      '字数',
      '渠道',
      '截稿',
      '备注',
      '备注 副本',
    ]);
    expect(gridRef.value?.getPendingColumnUndo()?.changeId).toBeTruthy();
    // 复制列进入顶部统一撤销栈，底部不弹提示条
    expect(showNotice.mock.calls.some(([, , options]) => options?.action)).toBe(false);
    expect(gridRef.value?.getUndoState().canUndo).toBe(true);

    // 通过统一撤销栈撤回复制列
    await gridRef.value?.undo();
    await flushUi();
    expect(harness.mutations.some(m => m.kind === 'undo')).toBe(true);
    expect(harness.columnsRef.value.map(c => c.label)).toEqual(['标题', '字数', '渠道', '截稿', '备注']);

    // 5. 冻结到此列 & 取消冻结
    const wordsTrigger = host.querySelector<HTMLButtonElement>(
      '.base-grid__header-cell[data-column-id="c_words"] [data-col-action="menu"]'
    )!;
    wordsTrigger.click();
    await flushUi();
    activeMenuPanel()!.querySelector<HTMLElement>('.base-grid__menu-opt--action-freeze')!.click();
    await flushUi();
    expect(harness.frozenCountRef.value).toBe(2);
    expect(host.querySelectorAll('.base-grid__header-cell--frozen-left')).toHaveLength(2);
    expect(
      host.querySelector('.base-grid__header-cell[data-column-id="c_words"]')?.getAttribute('data-frozen-last')
    ).toBe('true');

    // 再打开已冻结列菜单，变为“取消冻结”
    host
      .querySelector<HTMLButtonElement>(
        '.base-grid__header-cell[data-column-id="c_words"] [data-col-action="menu"]'
      )!
      .click();
    await flushUi();
    expect(activeMenuPanel()!.querySelector('.base-grid__menu-opt--action-freeze')).toBeNull();
    activeMenuPanel()!.querySelector<HTMLElement>('.base-grid__menu-opt--action-unfreeze')!.click();
    await flushUi();
    expect(harness.frozenCountRef.value).toBe(1);
    expect(host.querySelectorAll('.base-grid__header-cell--frozen-left')).toHaveLength(1);

    // 6. 统一编辑列对话框：改名并按 Enter 提交
    host
      .querySelector<HTMLButtonElement>(
        '.base-grid__header-cell[data-column-id="c_note"] [data-col-action="menu"]'
      )!
      .click();
    await flushUi();
    activeMenuPanel()!.querySelector<HTMLElement>('.base-grid__menu-opt--action-edit')!.click();
    await flushUi();
    const editNameInput = document.querySelector<HTMLInputElement>(
      '[data-column-dialog="edit"] input[data-edit-col-name="true"], [data-column-dialog="edit"] [data-edit-col-name="true"] input'
    )!;
    editNameInput.value = '补充备注';
    editNameInput.dispatchEvent(new Event('input', { bubbles: true }));
    await nextTick();
    editNameInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await flushUi();
    expect(harness.columnsRef.value.find(c => c.id === 'c_note')?.label).toBe('补充备注');
  });

  it('surfaces a clear error notice when undoing a duplicated column hits duplicate_column_in_use', async () => {
    cleanups.push(stubGeometry());
    const harness = createHeaderMenuHarness({ undoConflict: true });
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
        }),
    });
    provideTestLocalization(app);
    app.mount(host);
    cleanups.push(() => app.unmount());
    await flushUi();

    host
      .querySelector<HTMLButtonElement>(
        '.base-grid__header-cell[data-column-id="c_note"] [data-col-action="menu"]'
      )!
      .click();
    await flushUi();
    document.querySelector<HTMLElement>('.base-grid__menu-opt--action-duplicate')!.click();
    await flushUi();

    expect(await gridRef.value?.undoLastColumnChange()).toBe(false);
    await flushUi();
    expect(showNotice).toHaveBeenCalledWith(expect.stringContaining(duplicateColumnInUseMessage), 'error');
  });

  it('supports keyboard-driven right insert, duplicate with same-table source refresh undo, and freeze/unfreeze', async () => {
    cleanups.push(stubGeometry());
    const harness = createHeaderMenuHarness();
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
          frozenColumnCount: harness.frozenCountRef.value,
          'onUpdate:frozenColumnCount': (count: number) => {
            harness.frozenCountRef.value = count;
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

    async function pickMenuItemByKeyboard(
      columnId: string,
      targetClass: string
    ): Promise<void> {
      const trigger = host.querySelector<HTMLButtonElement>(
        `.base-grid__header-cell[data-column-id="${columnId}"] [data-col-action="menu"]`
      )!;
      trigger.focus();
      trigger.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true })
      );
      await flushUi();
      const panel = activeMenuPanel()!;
      const menuEl = panel.querySelector<HTMLElement>('[role="menu"]') ?? panel;
      // 文字列最上面是“自动换行”开关项（menuitemcheckbox），一并算进键盘移动的顺序。
      const items = Array.from(menuEl.querySelectorAll<HTMLButtonElement>('[role^="menuitem"]'));
      const targetIdx = items.findIndex(el => el.classList.contains(targetClass));
      expect(targetIdx).toBeGreaterThanOrEqual(0);
      // CustomSelect 打开菜单时自动聚焦首项（index 0），按 ArrowDown 逐项移动 roving focus 至目标项。
      expect(document.activeElement).toBe(items[0]);
      for (let i = 0; i < targetIdx; i++) {
        (document.activeElement as HTMLElement).dispatchEvent(
          new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true })
        );
        await nextTick();
      }
      expect(document.activeElement).toBe(items[targetIdx]);
      // 原生 <button> 在浏览器中按 Enter/Space 触发 click；在 jsdom 中直接激活当前键盘聚焦项。
      (document.activeElement as HTMLButtonElement).click();
      await flushUi();
    }

    // 1. 键盘右侧插入：截稿 -> 右侧插入 -> 输入名称按 Enter 提交
    await pickMenuItemByKeyboard('c_due', 'base-grid__menu-opt--action-insertRight');
    const dueHeader = host.querySelector<HTMLElement>(
      '.base-grid__header-cell[data-column-id="c_due"]'
    )!;
    expect(dueHeader.getAttribute('data-insert-side')).toBe('right');
    expect(document.querySelector('[data-new-col-insert-hint="true"]')?.textContent?.trim()).toBe(
      '插入到“截稿”右侧'
    );
    const nameInput = document.querySelector<HTMLInputElement>(
      '[data-new-column-popover="true"] input[data-create-col-name="true"], [data-new-column-popover="true"] [data-create-col-name="true"] input'
    )!;
    nameInput.value = '审校人';
    nameInput.dispatchEvent(new Event('input', { bubbles: true }));
    await nextTick();
    nameInput.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
    );
    await flushUi();
    expect(harness.columnsRef.value.map(c => c.label)).toEqual([
      '标题',
      '字数',
      '截稿',
      '审校人',
      '备注',
    ]);

    // 2. 键盘复制列，并在同表布局刷新重建 source 对象后仍保留撤回条与撤回能力
    await pickMenuItemByKeyboard('c_note', 'base-grid__menu-opt--action-duplicate');
    expect(harness.columnsRef.value.map(c => c.label)).toEqual([
      '标题',
      '字数',
      '截稿',
      '审校人',
      '备注',
      '备注 副本',
    ]);
    // 模拟正式页 useTableView 布局刷新重建 source 对象（containerId 不变）
    harness.tableRef.value = {
      ...harness.tableRef.value,
      source: {
        ...harness.tableRef.value.source,
        layoutTarget: { viewId: 'v_main', expectedLayoutRevision: 3 },
      },
    };
    await flushUi();
    expect(gridRef.value?.getPendingColumnUndo()?.changeId).toBeTruthy();
    expect(gridRef.value?.getUndoState().canUndo).toBe(true);
    host
      .querySelector<HTMLElement>('.base-grid')!
      .dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true }));
    await flushUi();
    expect(harness.columnsRef.value.map(c => c.label)).toEqual([
      '标题',
      '字数',
      '截稿',
      '审校人',
      '备注',
    ]);

    // 3. 键盘冻结到此列与取消冻结
    await pickMenuItemByKeyboard('c_words', 'base-grid__menu-opt--action-freeze');
    expect(harness.frozenCountRef.value).toBe(2);
    expect(host.querySelectorAll('.base-grid__header-cell--frozen-left')).toHaveLength(2);
    await pickMenuItemByKeyboard('c_words', 'base-grid__menu-opt--action-unfreeze');
    expect(harness.frozenCountRef.value).toBe(1);
    expect(host.querySelectorAll('.base-grid__header-cell--frozen-left')).toHaveLength(1);
  });
});

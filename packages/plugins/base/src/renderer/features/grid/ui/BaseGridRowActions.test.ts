// @vitest-environment jsdom
import { showNotice } from '../../../shared/testkit/workspaceNotifications';
import { SHARED_COMPONENT_LOCALIZATION_PORT_KEY } from '@linnya/renderer-ui/localization';
import { createApp, h, nextTick } from 'vue';
import { describe, expect, it, vi } from 'vitest';
import { createDevGridFixture } from '../../../dev/devGridAdapter';
import { createDevTaskPort } from '../../../dev/devTaskPort';
import type { BaseGridColumn, BaseGridTableSource } from '../definitions/gridTypes';
import { BASE_GRID_ROW_NUMBER_COLUMN_WIDTH } from '../functions/columnLayout';
import BaseGrid from './BaseGrid.vue';

async function flushUi(): Promise<void> {
  await nextTick();
  await new Promise(resolve => setTimeout(resolve, 20));
  await nextTick();
}

describe('BaseGrid 行首手柄菜单与行右键菜单', () => {
  const columns: readonly BaseGridColumn[] = [
    { id: 'c0', label: '名称', type: 'text', width: 200 },
    { id: 'c1', label: '金额', type: 'number', width: 120 },
  ];

  async function mountGrid(opts: { readonly withTasks?: boolean } = {}) {
    const adapter = createDevGridFixture({ rows: 5, columns: 2, delayMs: 0 });
    const dupSpy = vi.spyOn(adapter.source.operations!, 'duplicateRow');
    const addSpy = vi.spyOn(adapter.source.operations!, 'addRow');
    const delSpy = vi.spyOn(adapter.source.operations!, 'deleteRows');
    const openedDetails: string[] = [];

    const tasks = opts.withTasks
      ? createDevTaskPort({
          writeStatusCell: async () => 2,
        })
      : undefined;

    const table: BaseGridTableSource = {
      source: adapter.source,
      containerId: adapter.containerId,
      columnIds: adapter.columnIds,
      sorts: [],
      ...(tasks ? { tasks } : {}),
    };

    const host = document.createElement('div');
    host.style.width = '900px';
    host.style.height = '400px';
    document.body.appendChild(host);

    let gridHandle: InstanceType<typeof BaseGrid> | null = null;
    const app = createApp({
      render: () =>
        h(BaseGrid, {
          ref: inst => {
            gridHandle = inst as InstanceType<typeof BaseGrid> | null;
          },
          table,
          columns,
          onOpenRowDetail: (rowId: string) => openedDetails.push(rowId),
        }),
    });
    app.provide(SHARED_COMPONENT_LOCALIZATION_PORT_KEY, {
      message: (_k, fallback) => fallback,
    });
    vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(400);
    vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(900);
    app.mount(host);
    await flushUi();

    return {
      host,
      app,
      adapter,
      dupSpy,
      addSpy,
      delSpy,
      openedDetails,
      getHandle: () => gridHandle!,
      unmount: () => {
        app.unmount();
        host.remove();
        vi.restoreAllMocks();
      },
    };
  }

  const rowIds = (host: HTMLElement) =>
    [...host.querySelectorAll<HTMLElement>('.base-grid__row')].map(row => row.dataset.rowId);

  function expectSelection(host: HTMLElement, index: number, rowId: string, columnId: string): void {
    const selected = host.querySelectorAll('[role="gridcell"][data-selected="true"]');
    expect(selected).toHaveLength(1);
    const cell = selected[0];
    expect(cell.getAttribute('data-row-id')).toBe(rowId);
    expect(cell.getAttribute('data-row-index')).toBe(String(index));
    expect(cell.getAttribute('data-column-id')).toBe(columnId);
    for (const edge of ['top', 'right', 'bottom', 'left']) {
      expect(cell.getAttribute(`data-sel-${edge}`)).toBe('true');
    }
    const handles = host.querySelectorAll('[data-fill-handle]');
    expect(handles).toHaveLength(1);
    expect(handles[0].parentElement).toBe(cell);
  }

  it('publishes the selected cell together with the new rows after deleting a preceding record', async () => {
    const ctx = await mountGrid();
    try {
      const { source, containerId } = ctx.adapter;
      expect(await ctx.getHandle().focusCellById('r2', 'c0')).toBe('focused');
      await nextTick();
      expectSelection(ctx.host, 2, 'r2', 'c0');
      const readWindow = source.readWindow.bind(source);
      let releaseRead: (() => void) | undefined;
      const gate = new Promise<void>(resolve => { releaseRead = resolve; });
      const read = vi.spyOn(source, 'readWindow').mockImplementationOnce(async query => {
        await gate;
        return readWindow(query);
      });
      const before = rowIds(ctx.host);
      const removed = await source.operations?.deleteRow({ containerId, rowId: 'r0', expectedVersion: 1 });
      expect(removed?.ok).toBe(true);
      await vi.waitFor(() => expect(read).toHaveBeenCalled());
      expect(before).toEqual(['r0', 'r1', 'r2', 'r3', 'r4']);
      expect(rowIds(ctx.host)).toEqual(before);
      expectSelection(ctx.host, 2, 'r2', 'c0');
      releaseRead?.();
      await vi.waitFor(() => expect(rowIds(ctx.host)).toEqual(['r1', 'r2', 'r3', 'r4']));
      expectSelection(ctx.host, 1, 'r2', 'c0');
    } finally {
      ctx.unmount();
    }
  });

  it('moves the outline and handle with the selected record on drop, confirmation and rollback', async () => {
    const ctx = await mountGrid();
    try {
      const operations = ctx.adapter.source.operations;
      if (!operations?.moveRows) throw new Error('missing fixture moveRows');
      const moveRows = operations.moveRows.bind(operations);
      const move = vi.spyOn(operations, 'moveRows');
      expect(await ctx.getHandle().focusCellById('r2', 'c0')).toBe('focused');
      await nextTick();
      expectSelection(ctx.host, 2, 'r2', 'c0');
      const before = ['r0', 'r1', 'r2', 'r3', 'r4'];
      const reordered = ['r2', 'r0', 'r1', 'r3', 'r4'];
      let releaseMove: (() => void) | undefined;
      const rejectGate = new Promise<void>(resolve => { releaseMove = resolve; });
      move.mockImplementationOnce(async () => {
        await rejectGate;
        return { ok: false, code: 'version_conflict', message: '记录已被修改，请重试。' };
      });
      const rejected = ctx.getHandle().reorderRowsByIndices(2, 0, 'before');
      await vi.waitFor(() => expect(rowIds(ctx.host)).toEqual(reordered));
      expect(move).toHaveBeenCalledTimes(1);
      expectSelection(ctx.host, 0, 'r2', 'c0');
      releaseMove?.();
      expect(await rejected).toBe(false);
      await nextTick();
      expect(rowIds(ctx.host)).toEqual(before);
      expectSelection(ctx.host, 2, 'r2', 'c0');
      expect(showNotice).toHaveBeenCalledWith(expect.stringContaining('记录已被修改，请重试。'), 'error');

      const confirmGate = new Promise<void>(resolve => { releaseMove = resolve; });
      move.mockImplementationOnce(async request => {
        await confirmGate;
        return moveRows(request);
      });
      const accepted = ctx.getHandle().reorderRowsByIndices(2, 0, 'before');
      await vi.waitFor(() => expect(rowIds(ctx.host)).toEqual(reordered));
      releaseMove?.();
      expect(await accepted).toBe(true);
      await flushUi();
      expect(rowIds(ctx.host)).toEqual(reordered);
      expectSelection(ctx.host, 0, 'r2', 'c0');
      expect(ctx.getHandle().getSelectionBounds()).toMatchObject({ startRow: 0, endRow: 0 });
      ctx.host.querySelector('.base-grid__viewport')?.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true })
      );
      await nextTick();
      expectSelection(ctx.host, 1, 'r0', 'c0');
    } finally {
      ctx.unmount();
    }
  });

  it('普通表：点击行首 ⋮⋮ 手柄打开菜单并支持打开详情、复制记录（并定位到副本）、在下方新建记录与移入回收站', async () => {
    const ctx = await mountGrid();
    try {
      // 不再渲染行尾「⋮」单元格
      expect(ctx.host.querySelector('[data-row-action="more"]')).toBeNull();
      expect(ctx.host.querySelector('[data-row-end-cell="true"]')).toBeNull();

      // 1. 点击 r1 行首 ⋮⋮ 手柄 -> 打开详情
      const handleBtn1 = ctx.host.querySelector<HTMLButtonElement>(
        '[data-row-action="handle"][data-row-id="r1"]'
      );
      expect(handleBtn1).not.toBeNull();
      handleBtn1!.click();
      await nextTick();
      expect(document.querySelector('[data-row-menu-panel="true"]')).not.toBeNull();
      document
        .querySelector<HTMLElement>('.base-grid__menu-opt--row-open-detail')
        ?.click();
      await flushUi();
      expect(ctx.openedDetails).toEqual(['r1']);

      // 2. 点击 r1 行首手柄 -> 复制记录 -> 调用 duplicateRow 并定位选中副本（索引 2）
      ctx.host
        .querySelector<HTMLButtonElement>('[data-row-action="handle"][data-row-id="r1"]')
        ?.click();
      await nextTick();
      document
        .querySelector<HTMLElement>('.base-grid__menu-opt--row-duplicate')
        ?.click();
      await flushUi();
      expect(ctx.dupSpy).toHaveBeenCalledTimes(1);
      expect(ctx.dupSpy).toHaveBeenCalledWith({
        containerId: ctx.adapter.containerId,
        rowId: 'r1',
        expectedVersion: 1,
      });
      expect(ctx.getHandle().getActiveRowIndex()).toBe(2);
      expect(ctx.getHandle().getSelectionState().active?.rowId).toMatch(/^r_dup_/);

      // 3. 在下方新建记录
      const dupId = ctx.getHandle().getSelectionState().active!.rowId!;
      ctx.host
        .querySelector<HTMLButtonElement>(`[data-row-action="handle"][data-row-id="${dupId}"]`)
        ?.click();
      await nextTick();
      document
        .querySelector<HTMLElement>('.base-grid__menu-opt--row-insert-below')
        ?.click();
      await flushUi();
      expect(ctx.addSpy).toHaveBeenCalledTimes(1);
      expect(ctx.getHandle().getActiveRowIndex()).toBe(3);

      // 4. 移入回收站
      const insertedId = ctx.getHandle().getSelectionState().active!.rowId!;
      ctx.host
        .querySelector<HTMLButtonElement>(`[data-row-action="handle"][data-row-id="${insertedId}"]`)
        ?.click();
      await nextTick();
      document.querySelector<HTMLElement>('.base-grid__menu-opt--row-delete')?.click();
      await flushUi();
      expect(ctx.delSpy).toHaveBeenCalledTimes(1);
      expect(ctx.getHandle().getPendingRowRestore()?.rows).toHaveLength(1);
    } finally {
      ctx.unmount();
    }
  });

  it('任务表：行号列在最左，「＋」紧跟最后一个数据列且位于任务列之前，点击行首手柄或右键均可打开行菜单', async () => {
    const ctx = await mountGrid({ withTasks: true });
    try {
      // 表头顺序：行号列 -> 标题列 -> 滚动轨道 -> 「＋」列 -> 执行与审核列
      const headerRow = ctx.host.querySelector<HTMLElement>('.base-grid__header-row')!;
      // 冻结列的列宽手柄锚点是零宽粘性项，不占列位，比较列顺序时排除。
      const headerChildren = Array.from(headerRow.children).filter(
        el => !el.classList.contains('base-grid__col-resize-anchor')
      );
      const rowNumIdx = headerChildren.findIndex(el =>
        el.classList.contains('base-grid__header-cell--row-number')
      );
      const frozenIdx = headerChildren.findIndex(el =>
        el.classList.contains('base-grid__header-cell--frozen-left')
      );
      const trackIdx = headerChildren.findIndex(el => el.classList.contains('base-grid__scroll-track'));
      const addIdx = headerChildren.findIndex(el => el.classList.contains('base-grid__header-cell--add-end'));
      const taskIdx = headerChildren.findIndex(el => el.classList.contains('base-grid__header-cell--task-end'));
      expect(rowNumIdx).toBe(0);
      expect(frozenIdx).toBe(1);
      expect(trackIdx).toBe(2);
      expect(addIdx).toBe(trackIdx + 1);
      expect(taskIdx).toBe(addIdx + 1);

      // 任务表行首有 ⋮⋮ 手柄入口，不再渲染行尾「⋮」按钮
      expect(ctx.host.querySelector('[data-row-action="more"]')).toBeNull();
      const handleBtn0 = ctx.host.querySelector<HTMLButtonElement>(
        '[data-row-action="handle"][data-row-id="r0"]'
      );
      expect(handleBtn0).not.toBeNull();

      // 右键行 r0 弹出菜单并执行复制记录
      const row0 = ctx.host.querySelector<HTMLElement>('.base-grid__row[data-row-id="r0"]')!;
      row0.dispatchEvent(
        new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 120, clientY: 80 })
      );
      await nextTick();

      const panel = document.querySelector<HTMLElement>('[data-row-menu-panel="true"]');
      expect(panel).not.toBeNull();
      expect(panel?.getAttribute('data-row-menu-id')).toBe('r0');
      expect(panel?.querySelector('.base-grid__menu-opt--row-open-detail')).not.toBeNull();
      expect(panel?.querySelector('.base-grid__menu-opt--row-duplicate')).not.toBeNull();
      expect(panel?.querySelector('.base-grid__menu-opt--row-insert-below')).not.toBeNull();
      expect(panel?.querySelector('.base-grid__menu-opt--row-delete')).not.toBeNull();

      panel!.querySelector<HTMLElement>('.base-grid__menu-opt--row-duplicate')?.click();
      await flushUi();
      expect(ctx.dupSpy).toHaveBeenCalledTimes(1);
      expect(ctx.getHandle().getActiveRowIndex()).toBe(1);
      expect(ctx.getHandle().getSelectionState().active?.rowId).toMatch(/^r_dup_/);
    } finally {
      ctx.unmount();
    }
  });

  it('窄视口下取消右侧固定列，表头「＋」与行尾「⋮」紧跟最后一个数据列并随横向滚动移动', async () => {
    const adapter = createDevGridFixture({ rows: 4, columns: 6, delayMs: 0 });
    const narrowCols: readonly BaseGridColumn[] = adapter.columnIds.map((id, idx) => ({
      id,
      label: `列 ${idx}`,
      type: 'text',
      width: idx === 0 ? 180 : 140,
    }));
    const table: BaseGridTableSource = {
      source: adapter.source,
      containerId: adapter.containerId,
      columnIds: adapter.columnIds,
      sorts: [],
    };
    const host = document.createElement('div');
    host.style.width = '480px';
    host.style.height = '320px';
    document.body.appendChild(host);

    let gridHandle: InstanceType<typeof BaseGrid> | null = null;
    const app = createApp({
      render: () =>
        h(BaseGrid, {
          ref: inst => {
            gridHandle = inst as InstanceType<typeof BaseGrid> | null;
          },
          table,
          columns: narrowCols,
        }),
    });
    app.provide(SHARED_COMPONENT_LOCALIZATION_PORT_KEY, {
      message: (_k, fallback) => fallback,
    });
    vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(320);
    vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(480);

    try {
      app.mount(host);
      await flushUi();

      const viewport = host.querySelector<HTMLElement>('.base-grid__viewport')!;
      // 激活首格并用键盘向右移动到最后一列（第 5 列）
      host.querySelector<HTMLElement>('.base-grid__cell[data-row-index="0"][data-column-id]')!.dispatchEvent(
        new MouseEvent('mousedown', { bubbles: true, button: 0 })
      );
      await flushUi();

      // 表头「＋」紧跟数据列轨道，不再使用右侧固定列也不再渲染行尾「⋮」
      expect(host.querySelector('.base-grid__cell--frozen-right')).toBeNull();
      expect(host.querySelector('.base-grid__cell--row-end')).toBeNull();

      for (let step = 0; step < narrowCols.length - 1; step += 1) {
        viewport.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
      }
      await flushUi();

      expect(gridHandle!.getSelectionState().active?.columnIndex).toBe(narrowCols.length - 1);
      // 左侧固定区 = 行号列 + 180px 标题列，5 个滚动列宽 5 * 140 = 700，视口 480，尾部窄「＋」列 44px。
      expect(viewport.scrollLeft).toBe(BASE_GRID_ROW_NUMBER_COLUMN_WIDTH + 180 + 5 * 140 - 480);
      expect(gridHandle!.getHorizontalMetrics().maxScrollLeft).toBe(
        BASE_GRID_ROW_NUMBER_COLUMN_WIDTH + 180 + 5 * 140 + 44 - 480
      );
      expect(gridHandle!.getHorizontalMetrics().hasRightClip).toBe(false);
    } finally {
      app.unmount();
      host.remove();
      vi.restoreAllMocks();
    }
  });

  it('带排序视图下新增记录会定位并选中新行的首个单元格（鼠标与 Shift+Enter 键盘均成立）', async () => {
    const adapter = createDevGridFixture({ rows: 4, columns: 2, delayMs: 0 });
    const sortedTable: BaseGridTableSource = {
      source: adapter.source,
      containerId: adapter.containerId,
      columnIds: adapter.columnIds,
      sorts: [{ columnId: 'c1', direction: 'desc' }],
    };

    const host = document.createElement('div');
    host.style.width = '900px';
    host.style.height = '400px';
    document.body.appendChild(host);

    let gridHandle: InstanceType<typeof BaseGrid> | null = null;
    const app = createApp({
      render: () =>
        h(BaseGrid, {
          ref: inst => {
            gridHandle = inst as InstanceType<typeof BaseGrid> | null;
          },
          table: sortedTable,
          columns,
        }),
    });
    app.provide(SHARED_COMPONENT_LOCALIZATION_PORT_KEY, {
      message: (_k, fallback) => fallback,
    });
    vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(400);
    vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(900);

    try {
      app.mount(host);
      await flushUi();

      // 1. 鼠标点击底部「新建记录」：新行按排序落到对应位置且首格被选中并聚焦
      const addRowBtn = host.querySelector<HTMLButtonElement>('[data-grid-add-row="true"]')!;
      expect(addRowBtn).not.toBeNull();
      addRowBtn.click();
      await vi.waitFor(() => {
        const active = gridHandle!.getSelectionState().active;
        expect(active?.rowId).toBeTruthy();
        expect(['r0', 'r1', 'r2', 'r3']).not.toContain(active?.rowId);
        expect(active?.columnIndex).toBe(0);
        expect(active?.columnId).toBe('c0');
      });
      const firstCreatedId = gridHandle!.getSelectionState().active!.rowId!;
      const firstCreatedIdx = gridHandle!.getSelectionState().active!.rowIndex;
      await vi.waitFor(() => {
        const activeCell = host.querySelector<HTMLElement>(
          `.base-grid__cell[data-row-index="${firstCreatedIdx}"][data-column-id="c0"]`
        );
        expect(activeCell?.getAttribute('data-active')).toBe('true');
      });

      // 2. 宿主（工具栏新增记录）创建新行后调用 focusRowById({ selectFirstCell: true }) 选中新行首格
      const receipt = await adapter.source.operations!.addRow({
        containerId: adapter.containerId,
        afterRowId: null,
      });
      expect(receipt.ok).toBe(true);
      if (!receipt.ok) return;
      const toolbarCreatedId = receipt.result.rowId;
      const focused = await gridHandle!.focusRowById(toolbarCreatedId, { selectFirstCell: true });
      expect(focused).toBe(true);
      await flushUi();
      expect(gridHandle!.getSelectionState().active?.rowId).toBe(toolbarCreatedId);
      expect(gridHandle!.getSelectionState().active?.columnIndex).toBe(0);
      expect(gridHandle!.getSelectionState().active?.columnId).toBe('c0');

      // 3. 键盘 Shift+Enter 在排序视图下同样选中新行首个单元格
      const viewport = host.querySelector<HTMLElement>('.base-grid__viewport')!;
      viewport.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', shiftKey: true, bubbles: true })
      );
      await vi.waitFor(() => {
        const active = gridHandle!.getSelectionState().active;
        expect(active?.rowId).toBeTruthy();
        expect(active?.rowId).not.toBe(firstCreatedId);
        expect(active?.rowId).not.toBe(toolbarCreatedId);
        expect(['r0', 'r1', 'r2', 'r3']).not.toContain(active?.rowId);
        expect(active?.columnIndex).toBe(0);
        expect(active?.columnId).toBe('c0');
      });
    } finally {
      app.unmount();
      host.remove();
      vi.restoreAllMocks();
    }
  });
});

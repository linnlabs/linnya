// @vitest-environment jsdom
import { SHARED_COMPONENT_LOCALIZATION_PORT_KEY } from '@linnya/renderer-ui/localization';
import { createApp, h, nextTick } from 'vue';
import { describe, expect, it, vi } from 'vitest';
import { createDevGridFixture } from '../../../dev/devGridAdapter';
import { createDevTaskPort } from '../../../dev/devTaskPort';
import type { BaseGridColumn, BaseGridTableSource } from '../definitions/gridTypes';
import BaseGrid from './BaseGrid.vue';

async function flushUi(): Promise<void> {
  await nextTick();
  await new Promise(resolve => setTimeout(resolve, 20));
  await nextTick();
}

describe('BaseGrid 行尾更多菜单与行右键菜单', () => {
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

  it('普通表：行尾更多按钮支持打开详情、复制一行（并定位到副本）、在下方新增与移入回收站', async () => {
    const ctx = await mountGrid();
    try {
      // 1. 打开 r1 行尾更多菜单 -> 打开详情
      const moreBtn1 = ctx.host.querySelector<HTMLButtonElement>(
        '[data-row-action="more"][data-row-id="r1"]'
      );
      expect(moreBtn1).not.toBeNull();
      moreBtn1!.click();
      await nextTick();
      expect(document.querySelector('[data-row-menu-panel="true"]')).not.toBeNull();
      document
        .querySelector<HTMLElement>('.base-grid__menu-opt--row-open-detail')
        ?.click();
      await flushUi();
      expect(ctx.openedDetails).toEqual(['r1']);

      // 2. 打开 r1 更多菜单 -> 复制一行 -> 调用 duplicateRow 并定位选中副本（索引 2）
      ctx.host
        .querySelector<HTMLButtonElement>('[data-row-action="more"][data-row-id="r1"]')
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

      // 3. 在下方新增
      const dupId = ctx.getHandle().getSelectionState().active!.rowId!;
      ctx.host
        .querySelector<HTMLButtonElement>(`[data-row-action="more"][data-row-id="${dupId}"]`)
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
        .querySelector<HTMLButtonElement>(`[data-row-action="more"][data-row-id="${insertedId}"]`)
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

  it('任务表：同样提供行尾更多菜单与行右键菜单，全部行操作可用', async () => {
    const ctx = await mountGrid({ withTasks: true });
    try {
      // 任务表行尾应同时包含任务协作区和更多菜单按钮
      const moreBtn0 = ctx.host.querySelector<HTMLButtonElement>(
        '[data-row-action="more"][data-row-id="r0"]'
      );
      expect(moreBtn0).not.toBeNull();

      // 右键行 r0 弹出菜单并执行复制一行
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

  it('窄视口下未打开菜单的活动行不强制显露右侧行操作，键盘移动到最后一列时滚出完整单元格且留出尾部空间', async () => {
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
      host.querySelector<HTMLElement>('.base-grid__cell[data-row-index="0"][data-column-index="0"]')?.dispatchEvent(
        new MouseEvent('mousedown', { bubbles: true, button: 0 })
      );
      await flushUi();

      // 仅焦点在数据格、未打开行菜单时，行操作格不加 --row-actions-visible 避免遮挡数据内容
      const actionCell = host.querySelector<HTMLElement>('.base-grid__row[data-row-index="0"] .base-grid__cell--frozen-right');
      expect(actionCell).not.toBeNull();
      expect(actionCell?.classList.contains('base-grid__cell--row-actions-visible')).toBe(false);

      for (let step = 0; step < narrowCols.length - 1; step += 1) {
        viewport.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
      }
      await flushUi();

      expect(gridHandle!.getSelectionState().active?.columnIndex).toBe(narrowCols.length - 1);
      // 总宽 = 180 + 5 * 140 + 72 = 952，视口 480，滚到最后一列应保留尾部 72px 空间（scrollLeft = 472）
      expect(viewport.scrollLeft).toBe(180 + 5 * 140 + 72 - 480);
    } finally {
      app.unmount();
      host.remove();
      vi.restoreAllMocks();
    }
  });
});

// @vitest-environment jsdom
import { SHARED_COMPONENT_LOCALIZATION_PORT_KEY } from '@linnya/renderer-ui/localization';
import { createApp, h, nextTick } from 'vue';
import { describe, expect, it, vi } from 'vitest';
import { createDevGridFixture } from '../../../dev/devGridAdapter';
import type { BaseGridColumn, BaseGridTableSource } from '../definitions/gridTypes';
import {
  BASE_GRID_ROW_NUMBER_COLUMN_WIDTH,
  resolveRowNumberColumnWidth,
} from '../functions/columnLayout';
import BaseGrid from './BaseGrid.vue';

async function flushUi(): Promise<void> {
  await nextTick();
  await new Promise(resolve => setTimeout(resolve, 25));
  await nextTick();
}

describe('BaseGrid 独立行号列与行首鼠标/键盘交互', () => {
  async function mountGrid(opts: { readonly groupColumnId?: string; readonly rows?: number } = {}) {
    const adapter = createDevGridFixture({ rows: opts.rows ?? 5, columns: 3, delayMs: 0 });
    const moveSpy = vi.spyOn(adapter.source.operations!, 'moveRow');
    const moveRowsSpy = vi.spyOn(adapter.source.operations!, 'moveRows');
    const openedDetails: string[] = [];
    const columns: readonly BaseGridColumn[] = [
      { id: 'c0', label: '标题', type: 'text', width: 200 },
      { id: 'c1', label: '金额', type: 'number', width: 120 },
      { id: 'c2', label: '备注', type: 'text', width: 160 },
    ];
    const table: BaseGridTableSource = {
      source: adapter.source,
      containerId: adapter.containerId,
      columnIds: adapter.columnIds,
      sorts: [],
      ...(opts.groupColumnId ? { groupColumnId: opts.groupColumnId } : {}),
    };

    const host = document.createElement('div');
    host.style.width = '900px';
    host.style.height = '360px';
    document.body.appendChild(host);

    let handle: InstanceType<typeof BaseGrid> | null = null;
    const app = createApp({
      render: () =>
        h(BaseGrid, {
          ref: inst => {
            handle = inst as InstanceType<typeof BaseGrid> | null;
          },
          table,
          columns,
          onOpenRowDetail: (rowId: string) => openedDetails.push(rowId),
        }),
    });
    app.provide(SHARED_COMPONENT_LOCALIZATION_PORT_KEY, {
      message: (_k, fallback) => fallback,
    });
    const spies = [
      vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(360),
      vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(900),
      vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(360),
      vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(900),
    ];

    app.mount(host);
    await flushUi();

    return {
      host,
      adapter,
      moveSpy,
      moveRowsSpy,
      openedDetails,
      getHandle: () => handle!,
      unmount: () => {
        app.unmount();
        host.remove();
        for (const s of spies) s.mockRestore();
        vi.restoreAllMocks();
      },
    };
  }

  it('行号固定格（含行首留白槽）位于首列之前，静止时不显示展开钮与表头全选，悬停时浮出标题格右端展开钮', async () => {
    const ctx = await mountGrid();
    try {
      // 表头行号格宽即行号固定格总宽，标题格左偏移同宽且内部不再嵌套全选框。
      const rowNumHeader = ctx.host.querySelector<HTMLElement>('[data-header-row-number-cell="true"]')!;
      const titleHeader = ctx.host.querySelector<HTMLElement>('.base-grid__header-cell--frozen-left')!;
      expect(rowNumHeader.style.width).toBe(`${BASE_GRID_ROW_NUMBER_COLUMN_WIDTH}px`);
      expect(titleHeader.style.left).toBe(`${BASE_GRID_ROW_NUMBER_COLUMN_WIDTH}px`);
      expect(titleHeader.querySelector('[data-row-select-all="true"]')).toBeNull();
      expect(rowNumHeader.querySelector('[data-row-select-all="true"]')).not.toBeNull();
      expect(
        rowNumHeader.querySelector('.base-grid__header-select')?.classList.contains('base-grid__header-select--visible')
      ).toBe(false);

      // 底部统计首格对齐行号固定格 + 标题列总宽。
      const footerFrozen = ctx.host.querySelector<HTMLElement>('.base-grid__summary-cell--frozen-left')!;
      expect(footerFrozen.style.width).toBe(`${BASE_GRID_ROW_NUMBER_COLUMN_WIDTH + 200}px`);

      // 行号列连续编号 1..5，标题格不再塞入勾选框与拖动手柄，且静止时不渲染展开按钮。
      const rowNumberLabels = Array.from(
        ctx.host.querySelectorAll<HTMLElement>('[data-row-number-index="true"]')
      ).map(el => el.textContent?.trim());
      expect(rowNumberLabels).toEqual(['1', '2', '3', '4', '5']);

      const titleCell0 = ctx.host.querySelector<HTMLElement>(
        '.base-grid__cell--frozen-left[data-row-index="0"]'
      )!;
      expect(titleCell0.style.left).toBe(`${BASE_GRID_ROW_NUMBER_COLUMN_WIDTH}px`);
      expect(titleCell0.querySelector('[data-row-select-checkbox="true"]')).toBeNull();
      expect(titleCell0.querySelector('[data-row-drag-handle="true"]')).toBeNull();
      // 展开按钮常驻标题格右端容器，由 CSS :hover / :focus-within / [data-active-row] 控制显示与让宽。
      expect(titleCell0.querySelector('.base-grid__row-expand [data-row-action="expand-detail"]')).not.toBeNull();

      // 点击第 2 行展开按钮打开详情。
      const expandBtn = ctx.host.querySelector<HTMLButtonElement>(
        '[data-row-action="expand-detail"][data-row-id="r1"]'
      );
      expect(expandBtn).not.toBeNull();
      expandBtn!.click();
      await nextTick();
      expect(ctx.openedDetails).toEqual(['r1']);
    } finally {
      ctx.unmount();
    }
  });

  it('记录数超过 4 位时行号固定格按位数加宽，表头、数据行、冻结首列偏移与底部统计同步', async () => {
    const ctx = await mountGrid({ rows: 12_345 });
    try {
      const widened = resolveRowNumberColumnWidth(12_345);
      expect(widened).toBeGreaterThan(BASE_GRID_ROW_NUMBER_COLUMN_WIDTH);
      await vi.waitFor(() => {
        const rowNumHeader = ctx.host.querySelector<HTMLElement>(
          '[data-header-row-number-cell="true"]'
        )!;
        expect(rowNumHeader.style.width).toBe(`${widened}px`);
      });
      const titleHeader = ctx.host.querySelector<HTMLElement>('.base-grid__header-cell--frozen-left')!;
      expect(titleHeader.style.left).toBe(`${widened}px`);
      const rowNumberCell0 = ctx.host.querySelector<HTMLElement>(
        '.base-grid__cell--row-number[data-row-index="0"]'
      )!;
      expect(rowNumberCell0.style.width).toBe(`${widened}px`);
      const titleCell0 = ctx.host.querySelector<HTMLElement>(
        '.base-grid__cell--frozen-left[data-row-index="0"]'
      )!;
      expect(titleCell0.style.left).toBe(`${widened}px`);
      const footerFrozen = ctx.host.querySelector<HTMLElement>('.base-grid__summary-cell--frozen-left')!;
      expect(footerFrozen.style.width).toBe(`${widened + 200}px`);
    } finally {
      ctx.unmount();
    }
  });

  it('勾选部分行时仅已勾选行常显勾选框，未勾选行保持行号，表头左上全选框进入半选态且 Esc 可清空勾选', async () => {
    const ctx = await mountGrid();
    try {
      const checkRow = (rowId: string) => {
        const input = ctx.host.querySelector<HTMLInputElement>(
          `[data-row-select-checkbox="true"][data-row-id="${rowId}"] input[type="checkbox"]`
        );
        expect(input).not.toBeNull();
        input!.click();
      };

      checkRow('r1');
      checkRow('r3');
      await flushUi();

      // 已勾选行（r1、r3）常显勾选框并隐藏行号；未勾选行（r0、r2、r4）保持行号显示而不强制显框。
      for (const id of ['r1', 'r3']) {
        const numCell = ctx.host.querySelector<HTMLElement>(
          `[data-row-number-cell="true"][data-row-id="${id}"]`
        )!;
        expect(numCell.classList.contains('base-grid__cell--row-number-checked')).toBe(true);
        expect(
          numCell.querySelector('.base-grid__row-select')?.classList.contains('base-grid__row-select--visible')
        ).toBe(true);
      }
      for (const id of ['r0', 'r2', 'r4']) {
        const numCell = ctx.host.querySelector<HTMLElement>(
          `[data-row-number-cell="true"][data-row-id="${id}"]`
        )!;
        expect(numCell.classList.contains('base-grid__cell--row-number-checked')).toBe(false);
        expect(
          numCell.querySelector('.base-grid__row-select')?.classList.contains('base-grid__row-select--visible')
        ).toBe(false);
      }

      // 表头左上角全选框可见且为半选态（mixed）。
      const headerSelectWrap = ctx.host.querySelector<HTMLElement>('.base-grid__header-select')!;
      const headerCheckbox = ctx.host.querySelector<HTMLElement>('[data-row-select-all="true"]')!;
      expect(headerSelectWrap.classList.contains('base-grid__header-select--visible')).toBe(true);
      expect(headerSelectWrap.classList.contains('base-grid__header-select--indeterminate')).toBe(true);
      expect(headerCheckbox.getAttribute('aria-checked')).toBe('mixed');

      // 键盘 Esc 清空行勾选，表头全选框恢复隐藏。
      ctx.host.querySelector<HTMLElement>('.base-grid')!.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
      );
      await flushUi();
      expect(headerSelectWrap.classList.contains('base-grid__header-select--visible')).toBe(false);
    } finally {
      ctx.unmount();
    }
  });

  it('行首 ⋮⋮ 手柄区分鼠标点击开菜单、鼠标拖动调序与键盘开菜单/Esc 还焦点', async () => {
    const ctx = await mountGrid();
    try {
      const handle0 = ctx.host.querySelector<HTMLButtonElement>(
        '[data-row-drag-handle="true"][data-row-id="r0"]'
      )!;
      expect(handle0).not.toBeNull();
      expect(handle0.querySelector('svg[data-icon="drag-handle"]')).not.toBeNull();

      // 1. 鼠标轻点（位移 < 4px）：打开 CustomSelect 行菜单，不触发拖动调序。
      handle0.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0, clientX: 6, clientY: 50 }));
      window.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, button: 0, clientX: 6, clientY: 51 }));
      handle0.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await nextTick();
      expect(document.querySelector('[data-row-menu-panel="true"]')).not.toBeNull();
      expect(ctx.moveSpy).not.toHaveBeenCalled();
      expect(ctx.moveRowsSpy).not.toHaveBeenCalled();

      // 2. 键盘 Escape 关闭菜单并把焦点还回 ⋮⋮ 手柄。
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      await flushUi();
      expect(handle0.getAttribute('aria-expanded')).toBe('false');
      expect(
        document.querySelector('[data-row-menu-panel="true"]:not(.linnya-dropdown-leave-active)')
      ).toBeNull();
      expect(document.activeElement).toBe(handle0);

      // 3. 键盘聚焦 ⋮⋮ 手柄后触发 click（回车/空格）：打开行菜单。
      handle0.focus();
      handle0.click();
      await nextTick();
      expect(handle0.getAttribute('aria-expanded')).toBe('true');
      expect(
        document.querySelector('[data-row-menu-panel="true"]:not(.linnya-dropdown-leave-active)')
      ).not.toBeNull();
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      await flushUi();

      // 4. 鼠标按住 ⋮⋮ 并拖动超过阈值（>= 4px）到第 3 行下方：走调序，不打开行菜单。
      const row3 = ctx.host.querySelector<HTMLElement>('.base-grid__row[data-row-index="3"]')!;
      vi.spyOn(row3, 'getBoundingClientRect').mockReturnValue({
        x: 0,
        y: 140,
        top: 140,
        bottom: 176,
        left: 0,
        right: 900,
        width: 900,
        height: 36,
        toJSON: () => ({}),
      });
      handle0.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0, clientX: 6, clientY: 50 }));
      row3.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 6, clientY: 170 }));
      await nextTick();
      expect(row3.getAttribute('data-row-drop')).toBe('after');
      window.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, button: 0, clientX: 6, clientY: 170 }));
      await flushUi();

      expect(handle0.getAttribute('aria-expanded')).toBe('false');
      expect(
        document.querySelector('[data-row-menu-panel="true"]:not(.linnya-dropdown-leave-active)')
      ).toBeNull();
      expect(ctx.moveRowsSpy.mock.calls.length + ctx.moveSpy.mock.calls.length).toBeGreaterThanOrEqual(1);
    } finally {
      ctx.unmount();
    }
  });
});

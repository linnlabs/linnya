// @vitest-environment jsdom
import { hideNotice, showNotice } from '../../../shared/testkit/workspaceNotifications';
import type { JsonValue } from '@app/schemas';
import type { BaseRowWindowSource } from '@plugin/base/shared';
import { createApp, h, nextTick, shallowRef } from 'vue';
import { describe, expect, it, vi } from 'vitest';
import type { BaseGridColumn, BaseGridRowHeight, BaseGridTableSource } from '../definitions/gridTypes';
import BaseGrid from './BaseGrid.vue';
import BaseGridViewToolbar from './BaseGridViewToolbar.vue';

function createErgonomicsFixture() {
  const rows: Array<{
    rowId: string;
    version: number;
    cells: Record<string, JsonValue | undefined>;
  }> = [
    { rowId: 'r_alpha', version: 1, cells: { c_title: '开场镜头', c_done: false } },
    { rowId: 'r_beta', version: 1, cells: { c_title: '中段推进', c_done: true } },
    { rowId: 'r_gamma', version: 1, cells: { c_title: '结尾收束', c_done: false } },
  ];
  const writtenCells: Array<{ readonly rowId: string; readonly columnId: string; readonly value: JsonValue }> = [];

  const source: BaseRowWindowSource = {
    async count() {
      return rows.length;
    },
    async readWindow(req) {
      const start = req.window.kind === 'range' ? req.window.start : 0;
      const slice = rows.slice(start, start + req.window.limit).map(r => ({
        rowId: r.rowId,
        version: r.version,
        cells: { ...r.cells },
      }));
      return {
        start,
        rows: slice,
        totalCount: rows.length,
        hasNext: start + slice.length < rows.length,
        nextCursor: null,
      };
    },
    async locate(_q, rowId) {
      const idx = rows.findIndex(r => r.rowId === rowId);
      return idx >= 0 ? idx : null;
    },
    subscribe() {
      return () => undefined;
    },
    async writeCell(req) {
      const row = rows.find(r => r.rowId === req.rowId);
      if (!row) return { ok: false, code: 'not_found', message: 'missing' };
      row.cells[req.columnId] = req.value;
      row.version += 1;
      writtenCells.push({ rowId: req.rowId, columnId: req.columnId, value: req.value });
      return { ok: true, result: { rowId: req.rowId, columnId: req.columnId, version: row.version } };
    },
    async find(_q, search) {
      const matched = rows
        .map((row, idx) =>
          String(row.cells.c_title ?? '').includes(search.text) ? idx : -1
        )
        .filter(idx => idx >= 0);
      return {
        indices: matched,
        version: { dataRevision: 1, definitionRevision: 1, orderRevision: 1 },
      };
    },
  };

  const columns: readonly BaseGridColumn[] = [
    { id: 'c_title', label: '标题', type: 'text', width: 200 },
    { id: 'c_done', label: '已审核', type: 'checkbox', width: 96 },
  ];

  const table: BaseGridTableSource = {
    containerId: 'tbl_ergo',
    source,
    columnIds: ['c_title', 'c_done'],
    sorts: [],
  };

  return { table, columns, writtenCells };
}

function mockViewport() {
  if (typeof globalThis.CSS === 'undefined' || typeof globalThis.CSS.escape !== 'function') {
    Object.defineProperty(globalThis, 'CSS', {
      configurable: true,
      value: { escape: (val: string) => val },
    });
  }
  return [
    vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(400),
    vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(800),
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(400),
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(800),
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({
      x: 0,
      y: 0,
      top: 0,
      left: 0,
      right: 800,
      bottom: 400,
      width: 800,
      height: 400,
      toJSON: () => ({}),
    }),
  ];
}

describe('shortcuts, row height switcher, and record count', () => {
  it('即时写入重试只撤下原格的失败，其他行的失败仍保留', async () => {
    const { table, columns, writtenCells } = createErgonomicsFixture();
    const host = document.createElement('div');
    document.body.appendChild(host);
    const spies = mockViewport();
    const app = createApp(BaseGrid, { table, columns });
    const write = vi.spyOn(table.source, 'writeCell');
    try {
      app.mount(host);
      const toggle = async (id: string) => {
        const cell = host.querySelector<HTMLElement>(`[data-row-id="${id}"][data-column-id="c_done"]`)!;
        cell.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
        await nextTick();
        host.querySelector('.base-grid__viewport')!.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
      };
      await vi.waitFor(() => expect(host.querySelector('[data-row-id="r_alpha"]')).not.toBeNull());
      for (const [index, row] of ['r_alpha', 'r_beta', 'r_alpha'].entries()) {
        write.mockRejectedValueOnce(new Error('保存失败'));
        await toggle(row);
        await vi.waitFor(() => expect(showNotice).toHaveBeenCalledTimes(index + 1));
      }
      const [first, other, repeated] = showNotice.mock.calls.map(([, , options]) => options?.recoveryKey);
      expect(first).toBeTruthy();
      expect(other).toBeTruthy();
      expect(first).toBe(repeated);
      expect(first).not.toBe(other);
      expect(hideNotice).not.toHaveBeenCalled();
      await toggle('r_alpha');
      await vi.waitFor(() => expect(writtenCells).toHaveLength(1));
      expect(hideNotice.mock.calls).toEqual([[first]]);
    } finally {
      app.unmount();
      host.remove();
      for (const spy of spies) spy.mockRestore();
    }
  });

  it('点星失败后键入评分，提交成功会撤回同一格的错误', async () => {
    const { table, columns, writtenCells } = createErgonomicsFixture();
    const host = document.createElement('div');
    document.body.appendChild(host);
    const spies = mockViewport();
    const app = createApp(BaseGrid, {
      table: { ...table, columnIds: ['c_title', 'c_score'] },
      columns: [columns[0], { id: 'c_score', label: '评分', type: 'rating', width: 160 }],
    });
    vi.spyOn(table.source, 'writeCell').mockRejectedValueOnce(new Error('保存失败'));
    try {
      app.mount(host);
      const star = await vi.waitFor(() => {
        const target = host.querySelector('[data-row-id="r_alpha"] [data-rating-star="3"]');
        expect(target).not.toBeNull();
        return target!;
      });
      star.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
      await vi.waitFor(() => expect(showNotice).toHaveBeenCalledOnce());
      const key = showNotice.mock.lastCall?.[2]?.recoveryKey;
      expect(key).toBeTruthy();
      host.querySelector('.base-grid__viewport')!.dispatchEvent(new KeyboardEvent('keydown', { key: '3', bubbles: true }));
      await nextTick();
      const input = host.querySelector('[data-row-id="r_alpha"][data-column-id="c_score"] input');
      expect(input).not.toBeNull();
      input!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      await vi.waitFor(() => expect(hideNotice.mock.calls).toEqual([[key]]));
      expect(writtenCells).toEqual([{ rowId: 'r_alpha', columnId: 'c_score', value: 3 }]);
    } finally {
      app.unmount();
      host.remove();
      for (const spy of spies) spy.mockRestore();
    }
  });

  it('双击评分的星只评一次分，不弹编辑框也不报冲突；没有星可点的旧分数仍可双击改', async () => {
    const { table, columns, writtenCells } = createErgonomicsFixture();
    const host = document.createElement('div');
    document.body.appendChild(host);
    const spies = mockViewport();
    const app = createApp(BaseGrid, {
      table: { ...table, columnIds: ['c_title', 'c_score'] },
      columns: [columns[0], { id: 'c_score', label: '评分', type: 'rating', width: 160 }],
    });
    // 评分上限调低前打的 9 分：格子里画不出星，只显示数字。
    await table.source.writeCell({ containerId: 'tbl_ergo', rowId: 'r_beta', columnId: 'c_score', expectedVersion: 1, value: 9 });
    writtenCells.length = 0;
    showNotice.mockClear();
    const doubleClick = async (target: Element) => {
      for (const detail of [1, 2]) {
        target.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0, detail }));
        await nextTick();
      }
      target.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, button: 0, detail: 2 }));
      await nextTick();
    };
    try {
      app.mount(host);
      const star = await vi.waitFor(() => {
        const target = host.querySelector('[data-row-id="r_alpha"] [data-rating-star="4"]');
        expect(target).not.toBeNull();
        return target!;
      });
      await doubleClick(star);
      await vi.waitFor(() => expect(writtenCells).toEqual([{ rowId: 'r_alpha', columnId: 'c_score', value: 4 }]));
      expect(host.querySelector('[data-column-id="c_score"] input')).toBeNull();
      expect(showNotice).not.toHaveBeenCalled();

      await doubleClick(host.querySelector('[data-row-id="r_beta"][data-column-id="c_score"]')!);
      expect(host.querySelector('[data-row-id="r_beta"][data-column-id="c_score"] input')).not.toBeNull();
    } finally {
      app.unmount();
      host.remove();
      for (const spy of spies) spy.mockRestore();
    }
  });

  it('supports Cmd/Ctrl+F to open & focus find, Space on non-checkbox to open detail, Space on checkbox to toggle, toolbar 3-level row height, and bottom record count', async () => {
    const { table, columns, writtenCells } = createErgonomicsFixture();
    const rowHeightRef = shallowRef<BaseGridRowHeight>(36);
    const openedDetails: string[] = [];
    const gridRef = shallowRef<InstanceType<typeof BaseGrid> | null>(null);

    const host = document.createElement('div');
    document.body.appendChild(host);
    const spies = mockViewport();

    const app = createApp({
      render: () =>
        h('div', [
          h(BaseGridViewToolbar, {
            columns,
            rowHeight: rowHeightRef.value,
            findState: gridRef.value?.getFindState(),
            'onUpdate:rowHeight': (next: BaseGridRowHeight) => {
              rowHeightRef.value = next;
            },
            'onFind:open': () => gridRef.value?.openFind(),
            'onFind:close': () => gridRef.value?.closeFind(),
            'onFind:query': (q: string) => gridRef.value?.setFindQuery(q),
            'onFind:next': () => gridRef.value?.nextFindMatch(),
            'onFind:prev': () => gridRef.value?.prevFindMatch(),
          }),
          h(BaseGrid, {
            ref: gridRef,
            table,
            columns,
            rowHeight: rowHeightRef.value,
            onOpenRowDetail: (rowId: string) => {
              openedDetails.push(rowId);
            },
          }),
        ]),
    });

    try {
      app.mount(host);
      await vi.waitFor(() => {
        expect(host.querySelector('[data-row-id="r_alpha"]')).not.toBeNull();
      });

      // 1. 表格底部显示当前视图记录条数。
      const countEl = host.querySelector<HTMLElement>('[data-grid-record-count="true"]');
      expect(countEl?.textContent?.trim()).toBe('共 3 条记录');
      expect(countEl?.dataset.recordCount).toBe('3');
      expect(gridRef.value?.getTotalRecordCount()).toBe(3);

      // 2. 选中非勾选格（标题列），按空格打开记录详情且不进入编辑。
      const titleCell = host.querySelector<HTMLElement>(
        '.base-grid__cell[data-row-id="r_alpha"][data-column-id="c_title"]'
      );
      titleCell?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
      await nextTick();
      const viewport = host.querySelector<HTMLElement>('.base-grid__viewport');
      viewport?.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
      await nextTick();
      expect(openedDetails).toEqual(['r_alpha']);
      expect(gridRef.value?.getEditSession()).toBeNull();

      // 3. 选中勾选格，按空格切换勾选而不打开记录详情。
      const checkboxCell = host.querySelector<HTMLElement>(
        '.base-grid__cell[data-row-id="r_alpha"][data-column-id="c_done"]'
      );
      checkboxCell?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
      await nextTick();
      viewport?.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
      await vi.waitFor(() => {
        expect(writtenCells).toHaveLength(1);
      });
      expect(writtenCells[0]).toEqual({ rowId: 'r_alpha', columnId: 'c_done', value: true });
      expect(openedDetails).toEqual(['r_alpha']);

      // 4. 按 Cmd/Ctrl+F 拉起表内查找并聚焦查找输入框。
      viewport?.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'f', metaKey: true, bubbles: true })
      );
      await nextTick();
      await nextTick();
      expect(gridRef.value?.getFindState().open).toBe(true);
      const findInput = host.querySelector<HTMLInputElement>(
        'input[data-toolbar-find-input="true"]'
      );
      expect(findInput).not.toBeNull();
      expect(document.activeElement).toBe(findInput);

      // 5. 切换行高后，用当前档位的文案和尺寸核对已保存的选择。
      const rowHeightBtn = host.querySelector<HTMLButtonElement>(
        '[data-toolbar-row-height="true"] button'
      );
      expect(rowHeightBtn?.textContent?.trim()).toBe('行高');
      expect(rowHeightBtn?.getAttribute('aria-label')).toContain('行高：低');
      rowHeightBtn?.click();
      await nextTick();
      const menuId = rowHeightBtn?.getAttribute('aria-controls');
      const menuLayer = menuId ? document.getElementById(menuId) : document;
      const items = Array.from(
        (menuLayer ?? document).querySelectorAll<HTMLElement>('[role="menuitem"]')
      );
      expect(items.map(el => el.textContent?.trim())).toEqual(['低', '中', '高', '超高']);
      items[2]?.click();
      await nextTick();
      expect(rowHeightRef.value).toBe(88);
      expect(host.querySelector<HTMLElement>('.base-grid')?.dataset.rowHeight).toBe('88');
      expect(rowHeightBtn?.textContent?.trim()).toBe('行高');
      expect(rowHeightBtn?.getAttribute('aria-label')).toContain('行高：高');

      // 切换到“超高”档位（128px）。
      rowHeightBtn?.click();
      await nextTick();
      const extraMenuId = rowHeightBtn?.getAttribute('aria-controls');
      const extraMenuLayer = extraMenuId ? document.getElementById(extraMenuId) : document;
      const extraItems = Array.from(
        (extraMenuLayer ?? document).querySelectorAll<HTMLElement>('[role="menuitem"]')
      );
      extraItems[3]?.click();
      await nextTick();
      expect(rowHeightRef.value).toBe(128);
      expect(host.querySelector<HTMLElement>('.base-grid')?.dataset.rowHeight).toBe('128');
      expect(rowHeightBtn?.getAttribute('aria-label')).toContain('行高：超高');

      // 6. 键盘操作切换行高：打开行高菜单后通过 ArrowUp 移动焦点到“中”并激活，切换到 56px。
      rowHeightBtn?.click();
      await nextTick();
      await nextTick();
      const kbMenuId = rowHeightBtn?.getAttribute('aria-controls');
      const kbMenuLayer = kbMenuId ? document.getElementById(kbMenuId) : document;
      const kbMenuEl = (kbMenuLayer ?? document).querySelector<HTMLElement>('[role="menu"]')!;
      const kbItems = Array.from(kbMenuEl.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'));
      expect(kbItems).toHaveLength(4);
      // 菜单打开后聚焦当前选中项“超高”（index 3）；按 2 次 ArrowUp 聚焦“中”（index 1）。
      expect(document.activeElement).toBe(kbItems[3]);
      (document.activeElement as HTMLElement).dispatchEvent(
        new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true })
      );
      await nextTick();
      (document.activeElement as HTMLElement).dispatchEvent(
        new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true })
      );
      await nextTick();
      expect(document.activeElement).toBe(kbItems[1]);
      (document.activeElement as HTMLButtonElement).click();
      await nextTick();
      expect(rowHeightRef.value).toBe(56);
      expect(host.querySelector<HTMLElement>('.base-grid')?.dataset.rowHeight).toBe('56');
      expect(rowHeightBtn?.getAttribute('aria-label')).toContain('行高：中');
    } finally {
      app.unmount();
      host.remove();
      for (const s of spies) s.mockRestore();
    }
  });
});

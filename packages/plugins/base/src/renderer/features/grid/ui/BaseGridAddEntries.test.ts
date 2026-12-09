// @vitest-environment jsdom
import { SHARED_COMPONENT_LOCALIZATION_PORT_KEY } from '@linnya/renderer-ui/localization';
import type { BaseRowWindowSource } from '@plugin/base/shared';
import { createApp, h, nextTick } from 'vue';
import { describe, expect, it, vi } from 'vitest';
import type { BaseGridColumn, BaseGridTableSource } from '../definitions/gridTypes';
import BaseGrid from './BaseGrid.vue';

function createEditableGridFixture(): {
  readonly table: BaseGridTableSource;
  readonly columns: readonly BaseGridColumn[];
} {
  const columns: readonly BaseGridColumn[] = [
    { id: 'c0', label: '名称', type: 'text', width: 180 },
    { id: 'c1', label: '金额', type: 'number', width: 120 },
  ];
  const source: BaseRowWindowSource = {
    layoutTarget: { viewId: 'v1', expectedLayoutRevision: 1 },
    columnOperations: {
      readRoles: async () => ({ ok: true, result: {} }),
      setRoles: async () => ({ ok: true, result: { revision: 2, roles: {} } }),
      listTags: async () => [],
      previewType: async () => ({ ok: false, code: 'unsupported', message: 'stub' }),
      apply: async () => ({ ok: true, result: { columnId: 'c2', revision: 2, changeId: null } }),
    },
    operations: {
      addRow: async () => ({ ok: true, result: { rowId: 'r_new', version: 1 } }),
      deleteRow: async () => ({ ok: false, code: 'unsupported', message: 'stub' }),
      moveRow: async () => ({ ok: false, code: 'unsupported', message: 'stub' }),
      writeCells: async () => ({ ok: false, code: 'unsupported', message: 'stub', cells: [] }),
      saveViewColumns: async () => ({ ok: true, result: { viewId: 'v1', revision: 2 } }),
    },
    async readWindow() {
      return {
        start: 0,
        rows: [
          { rowId: 'r0', version: 1, cells: { c0: '第一条', c1: 100 } },
          { rowId: 'r1', version: 1, cells: { c0: '第二条', c1: 200 } },
        ],
        nextCursor: null,
      };
    },
    async count() {
      return 2;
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
  return {
    columns,
    table: { source, containerId: 'tbl_add_entries', columnIds: ['c0', 'c1'] },
  };
}

describe('BaseGrid header add-column and bottom add-row entries', () => {
  it('表头末尾加号派发 addColumn 事件，表格底部「新建记录」派发 addRow 事件', async () => {
    const { table, columns } = createEditableGridFixture();
    let addColumnCount = 0;
    let addRowCount = 0;

    const host = document.createElement('div');
    document.body.appendChild(host);
    const app = createApp({
      render: () =>
        h(BaseGrid, {
          table,
          columns,
          prefetchEnabled: false,
          onAddColumn: () => {
            addColumnCount += 1;
          },
          onAddRow: () => {
            addRowCount += 1;
          },
        }),
    });
    app.provide(SHARED_COMPONENT_LOCALIZATION_PORT_KEY, {
      message: (_k, fallback) => fallback,
    });

    try {
      vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(400);
      vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(800);
      app.mount(host);
      await nextTick();

      await vi.waitFor(() => {
        expect(host.querySelector('[data-col-action="add-column"]')).not.toBeNull();
        expect(host.querySelector('[data-grid-add-row="true"]')).not.toBeNull();
      });

      host.querySelector<HTMLButtonElement>('[data-col-action="add-column"]')?.click();
      expect(addColumnCount).toBe(1);

      const addRowBtn = host.querySelector<HTMLButtonElement>('[data-grid-add-row="true"]')!;
      expect(addRowBtn.textContent).toContain('新建记录');
      addRowBtn.click();
      expect(addRowCount).toBe(1);
    } finally {
      app.unmount();
      host.remove();
      vi.restoreAllMocks();
    }
  });

  it('底部「新建记录」整行容器本身为按钮，点击文字右侧空白区域或聚焦后按回车都触发新建且不误触发活动格编辑', async () => {
    const { table, columns } = createEditableGridFixture();
    let addRowCount = 0;

    const host = document.createElement('div');
    document.body.appendChild(host);
    const app = createApp({
      render: () =>
        h(BaseGrid, {
          table,
          columns,
          prefetchEnabled: false,
          onAddRow: () => {
            addRowCount += 1;
          },
        }),
    });
    app.provide(SHARED_COMPONENT_LOCALIZATION_PORT_KEY, {
      message: (_k, fallback) => fallback,
    });

    try {
      vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(400);
      vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(800);
      app.mount(host);
      await nextTick();

      await vi.waitFor(() => {
        expect(host.querySelector('.base-grid__add-row')).not.toBeNull();
        expect(host.querySelector('.base-grid__cell[data-row-index="0"][data-column-id="c0"]')).not.toBeNull();
      });

      // 先选中一个数据格，验证底部行按回车不会冒泡到网格视口误打开该格编辑器
      const firstCell = host.querySelector<HTMLElement>(
        '.base-grid__cell[data-row-index="0"][data-column-id="c0"]'
      )!;
      firstCell.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
      await nextTick();

      const addRow = host.querySelector<HTMLButtonElement>('.base-grid__add-row')!;
      const label = addRow.querySelector<HTMLElement>('[data-grid-add-row-label="true"]')!;
      expect(addRow.tagName).toBe('BUTTON');
      expect(addRow.getAttribute('data-grid-add-row')).toBe('true');
      expect(label).not.toBeNull();

      // 1. 直接在整行按钮空白区域（按钮本体而非文字标签）触发鼠标按下与点击
      addRow.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX: 520, clientY: 120 }));
      addRow.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 520, clientY: 120 }));
      await nextTick();
      expect(addRowCount).toBe(1);

      // 2. 键盘聚焦整行按钮并按 Enter，触发新建且不进入活动格行内编辑
      addRow.focus();
      expect(document.activeElement).toBe(addRow);
      addRow.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
      await nextTick();
      expect(addRowCount).toBe(2);
      expect(host.querySelector('.base-grid__cell--editing')).toBeNull();

      // 3. 键盘聚焦整行按钮并按 Space，同样触发新建
      addRow.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true }));
      await nextTick();
      expect(addRowCount).toBe(3);
    } finally {
      app.unmount();
      host.remove();
      vi.restoreAllMocks();
    }
  });
});

// @vitest-environment jsdom
import '../../../shared/testkit/workspaceNotifications';
import type { JsonValue } from '@app/schemas';
import { SHARED_COMPONENT_LOCALIZATION_PORT_KEY } from '@linnya/renderer-ui/localization';
import type { BaseRowChange, BaseRowWindowSource, BaseWindowRow } from '@plugin/base/shared';
import { createApp, h, nextTick } from 'vue';
import { describe, expect, it, vi } from 'vitest';
import type { BaseGridColumn, BaseGridTableSource } from '../definitions/gridTypes';
import BaseGrid from './BaseGrid.vue';

async function flushUi(): Promise<void> {
  await nextTick();
  await Promise.resolve();
  await nextTick();
  await new Promise(resolve => setTimeout(resolve, 15));
  await nextTick();
}

function createShortcutTestSource(initialRows: BaseWindowRow[]) {
  let rows = initialRows.map(r => ({ ...r, cells: { ...r.cells } }));
  let seq = 0;
  const listeners = new Set<(change: BaseRowChange) => void>();
  const addCalls: Array<{ readonly afterRowId?: string | null }> = [];
  const writeCellsCalls: Array<
    readonly { readonly rowId: string; readonly columnId: string; readonly value: JsonValue }[]
  > = [];

  const notify = (rowId = 'r0', version = 1) => {
    for (const fn of listeners) fn({ containerId: 'tbl_shortcuts', rowId, version });
  };

  const source: BaseRowWindowSource = {
    async readWindow(req) {
      const start = req.window.kind === 'range' ? req.window.start : 0;
      const limit = req.window.limit;
      return {
        start,
        rows: rows.slice(start, start + limit).map(r => ({ ...r, cells: { ...r.cells } })),
        nextCursor: null,
      };
    },
    async count() {
      return rows.length;
    },
    async locate(_q, rowId) {
      const idx = rows.findIndex(r => r.rowId === rowId);
      return idx >= 0 ? idx : null;
    },
    subscribe(_cid, listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    async writeCell(req) {
      const idx = rows.findIndex(r => r.rowId === req.rowId);
      if (idx < 0) return { ok: false, code: 'not_found', message: 'not found' };
      rows[idx] = {
        ...rows[idx],
        version: rows[idx].version + 1,
        cells: { ...rows[idx].cells, [req.columnId]: req.value },
      };
      notify(req.rowId, rows[idx].version);
      return {
        ok: true,
        result: { rowId: req.rowId, columnId: req.columnId, version: rows[idx].version },
      };
    },
    operations: {
      async addRow(req) {
        addCalls.push({ afterRowId: req.afterRowId });
        seq += 1;
        const created: BaseWindowRow = { rowId: `r_new_${seq}`, version: 1, cells: {} };
        const afterIdx = req.afterRowId ? rows.findIndex(r => r.rowId === req.afterRowId) : -1;
        if (afterIdx >= 0) rows.splice(afterIdx + 1, 0, created);
        else rows.push(created);
        notify();
        return { ok: true, result: { rowId: created.rowId, version: 1 } };
      },
      async deleteRow(req) {
        const idx = rows.findIndex(r => r.rowId === req.rowId);
        if (idx < 0) return { ok: false, code: 'not_found', message: 'not found' };
        const [removed] = rows.splice(idx, 1);
        notify();
        return { ok: true, result: { rowId: removed.rowId, version: removed.version + 1 } };
      },
      async moveRow(req) {
        return { ok: true, result: { rowId: req.rowId, version: req.expectedVersion + 1 } };
      },
      async saveViewColumns(req) {
        return {
          ok: true,
          result: { viewId: req.viewId ?? 'v1', revision: req.expectedLayoutRevision + 1 },
        };
      },
      async writeCells(req) {
        writeCellsCalls.push(
          req.cells.map(c => ({ rowId: c.rowId, columnId: c.columnId, value: c.value }))
        );
        const results: Array<{
          readonly rowId: string;
          readonly columnId: string;
          readonly version: number;
          readonly value: JsonValue;
        }> = [];
        for (const entry of req.cells) {
          const idx = rows.findIndex(r => r.rowId === entry.rowId);
          if (idx < 0) {
            return {
              ok: false,
              code: 'not_found',
              message: 'not found',
              cells: [{ rowId: entry.rowId, columnId: entry.columnId, code: 'not_found' }],
            };
          }
          rows[idx] = {
            ...rows[idx],
            version: rows[idx].version + 1,
            cells: { ...rows[idx].cells, [entry.columnId]: entry.value },
          };
          results.push({
            rowId: entry.rowId,
            columnId: entry.columnId,
            version: rows[idx].version,
            value: entry.value,
          });
        }
        notify();
        return { ok: true, result: results };
      },
    },
  };

  return {
    source,
    getRows: () => rows,
    addCalls,
    writeCellsCalls,
  };
}

describe('BaseGrid cell selection and keyboard shortcuts', () => {
  const columns: readonly BaseGridColumn[] = [
    { id: 'c_title', label: '标题', type: 'text', width: 160 },
    { id: 'c_num', label: '数量', type: 'number', width: 120 },
    { id: 'c_done', label: '完成', type: 'checkbox', width: 80 },
    { id: 'c_ro', label: '只读列', type: 'text', width: 120, readonly: true },
  ];

  async function mountGrid(initialRows: BaseWindowRow[]) {
    const fixture = createShortcutTestSource(initialRows);
    const table: BaseGridTableSource = {
      source: fixture.source,
      containerId: 'tbl_shortcuts',
      columnIds: columns.map(c => c.id),
      sorts: [],
    };
    const openedDetails: string[] = [];
    let gridHandle: InstanceType<typeof BaseGrid> | null = null;
    const host = document.createElement('div');
    host.style.width = '900px';
    host.style.height = '420px';
    document.body.appendChild(host);

    const spies = [
      vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(900),
      vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(420),
      vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(900),
      vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(420),
      vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({
        x: 0,
        y: 0,
        top: 0,
        left: 0,
        right: 900,
        bottom: 420,
        width: 900,
        height: 420,
        toJSON: () => ({}),
      }),
    ];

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
    app.mount(host);
    await flushUi();

    return {
      host,
      fixture,
      openedDetails,
      getHandle: () => gridHandle!,
      viewport: () => host.querySelector<HTMLElement>('.base-grid__viewport')!,
      unmount: () => {
        app.unmount();
        host.remove();
        for (const s of spies) s.mockRestore();
      },
    };
  }

  it('opens with no selection, enters on an arrow, and clears only on blank clicks', async () => {
    const ctx = await mountGrid([
      { rowId: 'r0', version: 1, cells: { c_title: '第一行' } },
      { rowId: 'r1', version: 1, cells: { c_title: '第二行' } },
    ]);
    try {
      const viewport = ctx.viewport();
      const grid = ctx.getHandle();
      expect(grid.getSelectionBounds()).toBeNull();
      expect(viewport.tabIndex).toBe(0);
      viewport.focus();
      await nextTick();
      expect(grid.getSelectionState().active).toBeNull();
      viewport.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true })
      );
      await flushUi();
      expect(grid.getSelectionState().active).toMatchObject({ rowId: 'r0', columnId: 'c_title' });

      const pressMouse = (selector: string) =>
        ctx.host.querySelector<HTMLElement>(selector)!.dispatchEvent(
          new MouseEvent('mousedown', { bubbles: true, button: 0 })
        );
      pressMouse('.base-grid__header-cell[data-column-id="c_title"]');
      pressMouse('[data-row-number-index]');
      expect(grid.getSelectionState().active?.rowId).toBe('r0');
      expect(viewport.querySelector('[data-fill-handle]')).not.toBeNull();

      pressMouse('.base-grid__row[data-row-id="r0"]');
      await nextTick();
      expect(grid.getSelectionBounds()).toBeNull();
      expect(viewport.querySelector('[data-fill-handle]')).toBeNull();
      expect(await grid.copySelection()).toBeNull();
      expect(await grid.clearSelection()).toBe(false);
      expect(await grid.fillToCell(1, 0)).toBe(false);
      expect(ctx.fixture.writeCellsCalls).toEqual([]);
      await ctx.fixture.source.writeCell({
        containerId: 'tbl_shortcuts',
        rowId: 'r0',
        columnId: 'c_title',
        expectedVersion: 1,
        value: '外部更新',
      });
      await flushUi();
      expect(viewport.textContent).toContain('外部更新');
      expect(grid.getSelectionState().active).toBeNull();
    } finally {
      ctx.unmount();
    }
  });

  it('cancels the editor on Escape before dismissing the cell selection', async () => {
    const ctx = await mountGrid([{ rowId: 'r0', version: 1, cells: { c_title: '保留原值' } }]);
    try {
      const viewport = ctx.viewport();
      const grid = ctx.getHandle();
      const cell = viewport.querySelector<HTMLElement>('[data-row-id="r0"][data-column-id="c_title"]')!;
      const press = (target: Element, key: string) =>
        target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
      cell.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
      press(cell, 'Enter');
      await flushUi();
      const editor = viewport.querySelector<HTMLInputElement>('.base-grid__editor-input')!;
      editor.value = '未提交的草稿';
      editor.dispatchEvent(new Event('input', { bubbles: true }));

      press(editor, 'Escape');
      await flushUi();
      expect(grid.getEditSession()).toBeNull();
      expect(grid.getSelectionState().active?.rowId).toBe('r0');
      expect(ctx.fixture.getRows()[0].cells.c_title).toBe('保留原值');
      expect(document.activeElement).toBe(cell);

      press(cell, 'Escape');
      await flushUi();
      expect(grid.getSelectionState().active).toBeNull();
      expect(document.activeElement).toBe(viewport);
    } finally {
      ctx.unmount();
    }
  });

  it('Shift+Enter 在当前行下方插入一行并选中新行首格，⌘E 打开当前记录详情', async () => {
    const ctx = await mountGrid([
      { rowId: 'r0', version: 1, cells: { c_title: '第一行', c_num: 10, c_done: false } },
      { rowId: 'r1', version: 1, cells: { c_title: '第二行', c_num: 20, c_done: true } },
    ]);

    try {
      // 选中 r0 的勾选列（第 2 列），按 ⌘E 打开 r0 详情
      const checkCell = ctx.host.querySelector<HTMLElement>(
        '.base-grid__cell[data-row-index="0"][data-column-id="c_done"]'
      )!;
      checkCell.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
      await flushUi();

      ctx.viewport().dispatchEvent(
        new KeyboardEvent('keydown', { key: 'e', metaKey: true, bubbles: true, cancelable: true })
      );
      await flushUi();
      expect(ctx.openedDetails).toEqual(['r0']);

      // 在第 2 列按 Shift+Enter -> 在 r0 下方插入新行并选中新行第 0 列（首格）
      ctx.viewport().dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'Enter',
          shiftKey: true,
          bubbles: true,
          cancelable: true,
        })
      );
      await flushUi();

      expect(ctx.fixture.addCalls).toEqual([{ afterRowId: 'r0' }]);
      const active = ctx.getHandle().getSelectionState().active;
      expect(active?.rowIndex).toBe(1);
      expect(active?.rowId).toBe('r_new_1');
      expect(active?.columnIndex).toBe(0);
      expect(active?.columnId).toBe('c_title');
    } finally {
      ctx.unmount();
    }
  });

  it('⌘D 将选区第一行值向下填充到选区其余行，并支持 ⌘Z 撤销；只读列与无效值按粘贴规则拦截', async () => {
    const ctx = await mountGrid([
      { rowId: 'r0', version: 1, cells: { c_title: '模板', c_num: 42, c_ro: '锁定' } },
      { rowId: 'r1', version: 1, cells: { c_title: '旧一', c_num: 1, c_ro: '原一' } },
      { rowId: 'r2', version: 1, cells: { c_title: '旧二', c_num: 2, c_ro: '原二' } },
    ]);

    try {
      // 1. 选区覆盖 r0..r2、c_title..c_num -> 按 ⌘D 向下填充
      ctx.host
        .querySelector<HTMLElement>('.base-grid__cell[data-row-index="0"][data-column-id="c_title"]')
        ?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
      ctx.host
        .querySelector<HTMLElement>('.base-grid__cell[data-row-index="2"][data-column-id="c_num"]')
        ?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0, shiftKey: true }));
      await flushUi();

      ctx.viewport().dispatchEvent(
        new KeyboardEvent('keydown', { key: 'd', metaKey: true, bubbles: true, cancelable: true })
      );
      await flushUi();

      expect(ctx.fixture.writeCellsCalls).toHaveLength(1);
      const rowsAfterFill = ctx.fixture.getRows();
      expect(rowsAfterFill[1].cells.c_title).toBe('模板');
      expect(rowsAfterFill[1].cells.c_num).toBe(42);
      expect(rowsAfterFill[2].cells.c_title).toBe('模板');
      expect(rowsAfterFill[2].cells.c_num).toBe(42);

      // 2. ⌘Z 撤销整批向下填充
      ctx.host.querySelector<HTMLElement>('.base-grid')!.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'z', metaKey: true, bubbles: true, cancelable: true })
      );
      await flushUi();
      const rowsAfterUndo = ctx.fixture.getRows();
      expect(rowsAfterUndo[1].cells.c_title).toBe('旧一');
      expect(rowsAfterUndo[1].cells.c_num).toBe(1);
      expect(rowsAfterUndo[2].cells.c_title).toBe('旧二');
      expect(rowsAfterUndo[2].cells.c_num).toBe(2);

      // 3. 包含只读列时按 ⌘D -> 整批拦截并标出 readonly 问题，不写入
      const writeCountBeforeReadonly = ctx.fixture.writeCellsCalls.length;
      ctx.host
        .querySelector<HTMLElement>('.base-grid__cell[data-row-index="0"][data-column-id="c_ro"]')
        ?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
      ctx.host
        .querySelector<HTMLElement>('.base-grid__cell[data-row-index="2"][data-column-id="c_ro"]')
        ?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0, shiftKey: true }));
      await flushUi();

      ctx.viewport().dispatchEvent(
        new KeyboardEvent('keydown', { key: 'd', ctrlKey: true, bubbles: true, cancelable: true })
      );
      await flushUi();

      expect(ctx.fixture.writeCellsCalls).toHaveLength(writeCountBeforeReadonly);
      expect(ctx.getHandle().getPasteState().issues.some(i => i.code === 'readonly')).toBe(true);
    } finally {
      ctx.unmount();
    }
  });

  it('源格数字列含非法值时 ⌘D 按粘贴规则拒绝并标注 invalid_value', async () => {
    const ctx = await mountGrid([
      { rowId: 'r0', version: 1, cells: { c_title: '源行', c_num: '不是数字' } },
      { rowId: 'r1', version: 1, cells: { c_title: '目标行', c_num: 1 } },
    ]);

    try {
      ctx.host
        .querySelector<HTMLElement>('.base-grid__cell[data-row-index="0"][data-column-id="c_num"]')
        ?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
      ctx.host
        .querySelector<HTMLElement>('.base-grid__cell[data-row-index="1"][data-column-id="c_num"]')
        ?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0, shiftKey: true }));
      await flushUi();

      ctx.viewport().dispatchEvent(
        new KeyboardEvent('keydown', { key: 'd', metaKey: true, bubbles: true, cancelable: true })
      );
      await flushUi();

      expect(ctx.fixture.writeCellsCalls).toHaveLength(0);
      expect(ctx.getHandle().getPasteState().issues.some(i => i.code === 'invalid_value')).toBe(
        true
      );
    } finally {
      ctx.unmount();
    }
  });

  it('正在编辑格子或输入法组字期间不触发 Shift+Enter、⌘D 与 ⌘E', async () => {
    const ctx = await mountGrid([
      { rowId: 'r0', version: 1, cells: { c_title: '甲', c_num: 1 } },
      { rowId: 'r1', version: 1, cells: { c_title: '乙', c_num: 2 } },
    ]);

    try {
      // 1. 输入法组字（isComposing: true）期间全部不触发
      ctx.host
        .querySelector<HTMLElement>('.base-grid__cell[data-row-index="0"][data-column-id="c_title"]')
        ?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
      ctx.host
        .querySelector<HTMLElement>('.base-grid__cell[data-row-index="1"][data-column-id="c_title"]')
        ?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0, shiftKey: true }));
      await flushUi();

      ctx.viewport().dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', shiftKey: true, isComposing: true, bubbles: true })
      );
      ctx.viewport().dispatchEvent(
        new KeyboardEvent('keydown', { key: 'd', metaKey: true, isComposing: true, bubbles: true })
      );
      ctx.viewport().dispatchEvent(
        new KeyboardEvent('keydown', { key: 'e', metaKey: true, isComposing: true, bubbles: true })
      );
      await flushUi();

      expect(ctx.fixture.addCalls).toHaveLength(0);
      expect(ctx.fixture.writeCellsCalls).toHaveLength(0);
      expect(ctx.openedDetails).toHaveLength(0);

      // 2. 进入行内编辑后，焦点在编辑框或视口上时全部三个快捷键都不触发
      ctx.host
        .querySelector<HTMLElement>('.base-grid__cell[data-row-index="0"][data-column-id="c_title"]')
        ?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
      await flushUi();
      expect(ctx.getHandle().getEditSession()).not.toBeNull();

      const editorInput = ctx.host.querySelector<HTMLElement>('.base-grid__editor-input');
      if (editorInput) {
        editorInput.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'd', metaKey: true, bubbles: true })
        );
        editorInput.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'e', metaKey: true, bubbles: true })
        );
      }
      ctx.viewport().dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', shiftKey: true, bubbles: true })
      );
      ctx.viewport().dispatchEvent(
        new KeyboardEvent('keydown', { key: 'd', metaKey: true, bubbles: true })
      );
      ctx.viewport().dispatchEvent(
        new KeyboardEvent('keydown', { key: 'e', metaKey: true, bubbles: true })
      );
      await flushUi();

      expect(ctx.getHandle().getEditSession()).not.toBeNull();
      expect(ctx.fixture.addCalls).toHaveLength(0);
      expect(ctx.fixture.writeCellsCalls).toHaveLength(0);
      expect(ctx.openedDetails).toHaveLength(0);
    } finally {
      ctx.unmount();
    }
  });

  it('单格与跨冻结列多格选区正确标注外框边并在右下角单元格挂载填充柄', async () => {
    const ctx = await mountGrid([
      { rowId: 'r0', version: 1, cells: { c_title: '甲', c_num: 10, c_done: false, c_ro: '只读1' } },
      { rowId: 'r1', version: 1, cells: { c_title: '乙', c_num: 20, c_done: true, c_ro: '只读2' } },
    ]);
    try {
      const cell = (rowIdx: number, colId: string) =>
        ctx.host.querySelector<HTMLElement>(
          `.base-grid__cell[data-row-index="${rowIdx}"][data-column-id="${colId}"]`
        )!;

      // 单格选中冻结首列第 0 行：四边全开，填充柄落在本格且所在行抬升层级
      cell(0, 'c_title').dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
      await flushUi();

      expect(cell(0, 'c_title').getAttribute('data-sel-top')).toBe('true');
      expect(cell(0, 'c_title').getAttribute('data-sel-right')).toBe('true');
      expect(cell(0, 'c_title').getAttribute('data-sel-bottom')).toBe('true');
      expect(cell(0, 'c_title').getAttribute('data-sel-left')).toBe('true');
      expect(cell(0, 'c_title').getAttribute('data-fill-handle-cell')).toBe('true');
      expect(cell(0, 'c_title').querySelector('[data-fill-handle="true"]')).not.toBeNull();
      expect(
        ctx.host
          .querySelector<HTMLElement>('.base-grid__row[data-row-index="0"]')!
          .classList.contains('base-grid__row--has-fill-handle')
      ).toBe(true);

      // Shift+方向键扩展到跨冻结列与滚动列的 2x2 矩形选区 (row 0..1, col c_title..c_num)
      ctx.viewport().dispatchEvent(
        new KeyboardEvent('keydown', { key: 'ArrowDown', shiftKey: true, bubbles: true })
      );
      ctx.viewport().dispatchEvent(
        new KeyboardEvent('keydown', { key: 'ArrowRight', shiftKey: true, bubbles: true })
      );
      await flushUi();

      // 左上角 (0, c_title)：仅上、左有外框边，不再挂填充柄
      expect(cell(0, 'c_title').getAttribute('data-sel-top')).toBe('true');
      expect(cell(0, 'c_title').getAttribute('data-sel-left')).toBe('true');
      expect(cell(0, 'c_title').getAttribute('data-sel-right')).toBeNull();
      expect(cell(0, 'c_title').getAttribute('data-sel-bottom')).toBeNull();
      expect(cell(0, 'c_title').querySelector('[data-fill-handle="true"]')).toBeNull();

      // 右上角 (0, c_num)：仅上、右有外框边
      expect(cell(0, 'c_num').getAttribute('data-sel-top')).toBe('true');
      expect(cell(0, 'c_num').getAttribute('data-sel-right')).toBe('true');
      expect(cell(0, 'c_num').getAttribute('data-sel-left')).toBeNull();
      expect(cell(0, 'c_num').getAttribute('data-sel-bottom')).toBeNull();

      // 左下角 (1, c_title)：仅下、左有外框边
      expect(cell(1, 'c_title').getAttribute('data-sel-bottom')).toBe('true');
      expect(cell(1, 'c_title').getAttribute('data-sel-left')).toBe('true');
      expect(cell(1, 'c_title').getAttribute('data-sel-top')).toBeNull();
      expect(cell(1, 'c_title').getAttribute('data-sel-right')).toBeNull();

      // 右下角 (1, c_num)：下、右有外框边并挂载唯一填充柄，第 1 行抬升层级
      expect(cell(1, 'c_num').getAttribute('data-sel-bottom')).toBe('true');
      expect(cell(1, 'c_num').getAttribute('data-sel-right')).toBe('true');
      expect(cell(1, 'c_num').getAttribute('data-fill-handle-cell')).toBe('true');
      expect(cell(1, 'c_num').querySelector('[data-fill-handle="true"]')).not.toBeNull();
      expect(ctx.host.querySelectorAll('[data-fill-handle="true"]')).toHaveLength(1);
      expect(
        ctx.host
          .querySelector<HTMLElement>('.base-grid__row[data-row-index="1"]')!
          .classList.contains('base-grid__row--has-fill-handle')
      ).toBe(true);
    } finally {
      ctx.unmount();
    }
  });
});

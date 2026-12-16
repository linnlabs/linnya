// @vitest-environment jsdom
import '../../../shared/testkit/workspaceNotifications';
import type { JsonValue } from '@app/schemas';
import { SHARED_COMPONENT_LOCALIZATION_PORT_KEY } from '@linnya/renderer-ui/localization';
import type {
  BaseFilter,
  BaseRowWindowSource,
  BaseSort,
} from '@plugin/base/shared';
import { createApp, h, nextTick, shallowRef } from 'vue';
import { describe, expect, it, vi } from 'vitest';
import type { BaseGridColumn, BaseGridTableSource } from '../definitions/gridTypes';
import BaseGrid from './BaseGrid.vue';

function createPasteAppendFixture(options?: {
  readonly sorts?: readonly BaseSort[];
  readonly filter?: BaseFilter;
  readonly failWriteCells?: boolean;
}) {
  const rows: Array<{
    rowId: string;
    version: number;
    cells: Record<string, JsonValue | undefined>;
  }> = [
    { rowId: 'r0', version: 1, cells: { c_title: '旧行 0', c_num: 10 } },
    { rowId: 'r1', version: 1, cells: { c_title: '旧行 1', c_num: 20 } },
  ];
  let createdSeq = 0;
  const addRowCalls: Array<{ readonly afterRowId: string | null }> = [];
  const deleteRowsCalls: Array<readonly string[]> = [];
  const writeCellsCalls: Array<readonly { readonly rowId: string; readonly columnId: string; readonly value: JsonValue }[]> = [];

  const source: BaseRowWindowSource = {
    async count() {
      return rows.length;
    },
    async readWindow(req) {
      const start = req.window.kind === 'range' ? req.window.start : 0;
      const limit = req.window.limit;
      const slice = rows.slice(start, start + limit).map(r => ({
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
      return { ok: true, result: { rowId: req.rowId, columnId: req.columnId, version: row.version } };
    },
    operations: {
      async addRow(req) {
        addRowCalls.push({ afterRowId: req.afterRowId });
        createdSeq += 1;
        const rowId = `r_new_${createdSeq}`;
        const insertAfterIdx =
          req.afterRowId === null ? -1 : rows.findIndex(r => r.rowId === req.afterRowId);
        const inserted = { rowId, version: 1, cells: {} };
        if (insertAfterIdx >= 0) rows.splice(insertAfterIdx + 1, 0, inserted);
        else rows.push(inserted);
        return { ok: true, result: { rowId, version: 1 } };
      },
      async deleteRow(req) {
        const idx = rows.findIndex(r => r.rowId === req.rowId);
        if (idx >= 0) rows.splice(idx, 1);
        return { ok: true, result: { rowId: req.rowId, version: req.expectedVersion + 1 } };
      },
      async deleteRows(req) {
        const ids = req.rows.map(r => r.rowId);
        deleteRowsCalls.push(ids);
        for (const id of ids) {
          const idx = rows.findIndex(r => r.rowId === id);
          if (idx >= 0) rows.splice(idx, 1);
        }
        return {
          ok: true,
          result: req.rows.map(r => ({ rowId: r.rowId, version: r.expectedVersion + 1 })),
        };
      },
      async moveRow() {
        return { ok: true, result: { rowId: 'r0', version: 2 } };
      },
      async saveViewColumns() {
        return { ok: true, result: { viewId: 'v1', revision: 2 } };
      },
      async writeCells(req) {
        writeCellsCalls.push(
          req.cells.map(c => ({ rowId: c.rowId, columnId: c.columnId, value: c.value }))
        );
        if (options?.failWriteCells) {
          return {
            ok: false,
            code: 'version_conflict',
            message: '目标行版本已变更。',
            cells: req.cells.map((c, i) => ({
              rowId: c.rowId,
              columnId: c.columnId,
              code: i === 0 ? 'version_conflict' : 'rolled_back',
            })),
          };
        }
        const results = req.cells.map(cell => {
          const row = rows.find(r => r.rowId === cell.rowId)!;
          row.cells[cell.columnId] = cell.value;
          row.version += 1;
          return {
            rowId: cell.rowId,
            columnId: cell.columnId,
            version: row.version,
            value: cell.value,
          };
        });
        return { ok: true, result: results };
      },
    },
  };

  const columns: readonly BaseGridColumn[] = [
    { id: 'c_title', label: '标题', type: 'text', width: 180 },
    { id: 'c_num', label: '金额', type: 'number', width: 120 },
  ];

  const table: BaseGridTableSource = {
    containerId: 'tbl_paste_append',
    source,
    columnIds: ['c_title', 'c_num'],
    sorts: options?.sorts ?? [],
    ...(options?.filter ? { filter: options.filter } : {}),
  };

  return { table, columns, rows, addRowCalls, deleteRowsCalls, writeCellsCalls };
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

describe('paste past bottom of table', () => {
  it('prompts confirmation before appending missing rows, then creates rows in order and writes atomically', async () => {
    const { table, columns, rows, addRowCalls, writeCellsCalls } = createPasteAppendFixture();
    const host = document.createElement('div');
    document.body.appendChild(host);
    const gridRef = shallowRef<InstanceType<typeof BaseGrid> | null>(null);
    const app = createApp({
      render: () =>
        h(BaseGrid, {
          ref: gridRef,
          table,
          columns,
          rowHeight: 36,
        }),
    });
    app.provide(SHARED_COMPONENT_LOCALIZATION_PORT_KEY, {
      message: (_k, fallback) => fallback,
    });
    const spies = mockViewport();

    try {
      app.mount(host);
      await vi.waitFor(() => {
        expect(host.querySelector('[data-row-id="r1"]')).not.toBeNull();
      });

      // 选中第 2 行（r1，表尾），粘贴 3 行内容（需要新增 2 行）。
      const r1Cell = host.querySelector<HTMLElement>(
        '.base-grid__cell[data-row-id="r1"][data-column-id="c_title"]'
      );
      r1Cell?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
      await nextTick();

      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

      await gridRef.value?.pasteClipboardData({
        text: '覆写行 1\t101\n新增行 2\t202\n新增行 3\t303',
      });
      await nextTick();

      // 确认前未建行、未写入，且弹出确认框提示“继续粘贴需新建 2 条记录”，不产生 Vue 透传警告。
      expect(addRowCalls).toHaveLength(0);
      expect(writeCellsCalls).toHaveLength(0);
      expect(gridRef.value?.getPendingPasteAppend()?.missingRowCount).toBe(2);
      expect(document.body.textContent).toContain('继续粘贴需新建 2 条记录');
      expect(
        warnSpy.mock.calls.filter(args => String(args[0] ?? '').includes('Extraneous non-props'))
      ).toHaveLength(0);

      warnSpy.mockRestore();
      // 取消后不建行不写入。
      gridRef.value?.cancelPasteAppend();
      await nextTick();
      expect(gridRef.value?.getPendingPasteAppend()).toBeNull();
      expect(rows).toHaveLength(2);

      // 再次触发粘贴并确认。
      await gridRef.value?.pasteClipboardData({
        text: '覆写行 1\t101\n新增行 2\t202\n新增行 3\t303',
      });
      await nextTick();
      const confirmed = await gridRef.value?.confirmPasteAppend();
      await nextTick();

      expect(confirmed).toBe(true);
      expect(addRowCalls).toEqual([{ afterRowId: 'r1' }, { afterRowId: 'r_new_1' }]);
      expect(writeCellsCalls).toHaveLength(1);
      expect(rows).toHaveLength(4);
      expect(rows[1].cells).toEqual({ c_title: '覆写行 1', c_num: 101 });
      expect(rows[2].cells).toEqual({ c_title: '新增行 2', c_num: 202 });
      expect(rows[3].cells).toEqual({ c_title: '新增行 3', c_num: 303 });
    } finally {
      app.unmount();
      host.remove();
      for (const s of spies) s.mockRestore();
    }
  });

  it('shows sort/filter position notice when view has sorting or filtering', async () => {
    const { table, columns } = createPasteAppendFixture({
      sorts: [{ columnId: 'c_num', direction: 'desc' }],
    });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const gridRef = shallowRef<InstanceType<typeof BaseGrid> | null>(null);
    const app = createApp({
      render: () =>
        h(BaseGrid, {
          ref: gridRef,
          table,
          columns,
          rowHeight: 36,
        }),
    });
    app.provide(SHARED_COMPONENT_LOCALIZATION_PORT_KEY, {
      message: (_k, fallback) => fallback,
    });
    const spies = mockViewport();

    try {
      app.mount(host);
      await vi.waitFor(() => {
        expect(host.querySelector('[data-row-id="r1"]')).not.toBeNull();
      });
      const r1Cell = host.querySelector<HTMLElement>(
        '.base-grid__cell[data-row-id="r1"][data-column-id="c_title"]'
      );
      r1Cell?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
      await nextTick();

      await gridRef.value?.pasteClipboardData({ text: 'A\t1\nB\t2' });
      await nextTick();

      expect(gridRef.value?.getPendingPasteAppend()?.hasSortOrFilter).toBe(true);
      expect(document.body.textContent).toContain('排序或筛选');
    } finally {
      app.unmount();
      host.remove();
      for (const s of spies) s.mockRestore();
    }
  });

  it('rejects whole batch without prompting or adding rows when any overflow cell fails validation', async () => {
    const { table, columns, rows, addRowCalls, writeCellsCalls } = createPasteAppendFixture();
    const host = document.createElement('div');
    document.body.appendChild(host);
    const gridRef = shallowRef<InstanceType<typeof BaseGrid> | null>(null);
    const app = createApp({
      render: () =>
        h(BaseGrid, {
          ref: gridRef,
          table,
          columns,
          rowHeight: 36,
        }),
    });
    const spies = mockViewport();

    try {
      app.mount(host);
      await vi.waitFor(() => {
        expect(host.querySelector('[data-row-id="r1"]')).not.toBeNull();
      });
      const r1Cell = host.querySelector<HTMLElement>(
        '.base-grid__cell[data-row-id="r1"][data-column-id="c_title"]'
      );
      r1Cell?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
      await nextTick();

      // 新增行中的数字列为非法文本 "不是数字"，整批直接拒绝，不弹确认框、不建行、不写库。
      await gridRef.value?.pasteClipboardData({
        text: '合法行\t99\n非法行\t不是数字',
      });
      await nextTick();

      expect(gridRef.value?.getPendingPasteAppend()).toBeNull();
      expect(addRowCalls).toHaveLength(0);
      expect(writeCellsCalls).toHaveLength(0);
      expect(rows).toHaveLength(2);
      expect(gridRef.value?.getPasteState().issues).toHaveLength(1);
      expect(gridRef.value?.getPasteState().issues[0]).toMatchObject({
        rowIndex: 2,
        columnId: 'c_num',
        code: 'invalid_value',
      });
    } finally {
      app.unmount();
      host.remove();
      for (const s of spies) s.mockRestore();
    }
  });

  it('rolls back newly created empty rows when atomic writeCells rejects after confirmation', async () => {
    const { table, columns, rows, addRowCalls, deleteRowsCalls } = createPasteAppendFixture({
      failWriteCells: true,
    });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const gridRef = shallowRef<InstanceType<typeof BaseGrid> | null>(null);
    const app = createApp({
      render: () =>
        h(BaseGrid, {
          ref: gridRef,
          table,
          columns,
          rowHeight: 36,
        }),
    });
    const spies = mockViewport();

    try {
      app.mount(host);
      await vi.waitFor(() => {
        expect(host.querySelector('[data-row-id="r1"]')).not.toBeNull();
      });
      const r1Cell = host.querySelector<HTMLElement>(
        '.base-grid__cell[data-row-id="r1"][data-column-id="c_title"]'
      );
      r1Cell?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
      await nextTick();

      await gridRef.value?.pasteClipboardData({
        text: '冲突行\t11\n新行 A\t22',
      });
      await nextTick();

      const ok = await gridRef.value?.confirmPasteAppend();
      await nextTick();

      expect(ok).toBe(false);
      expect(addRowCalls).toHaveLength(1);
      expect(deleteRowsCalls).toEqual([['r_new_1']]);
      expect(rows).toHaveLength(2);
      expect(gridRef.value?.getPasteState().summaryMessage).toContain('整批未写入');
    } finally {
      app.unmount();
      host.remove();
      for (const s of spies) s.mockRestore();
    }
  });
});

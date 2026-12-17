// @vitest-environment jsdom
import { SHARED_COMPONENT_LOCALIZATION_PORT_KEY } from '@linnya/renderer-ui/localization';
import type { BaseRowWindowSource, BaseWindowRow } from '@plugin/base/shared';
import { createApp, h, nextTick } from 'vue';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BaseGridColumn, BaseGridTableSource } from '../../grid';
import BaseBoardView from './BaseBoardView.vue';

function viewport() {
  const spies = [
    vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(600),
    vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(1000),
  ];
  return () => spies.forEach(spy => spy.mockRestore());
}

function createBoardSource(
  rows: readonly BaseWindowRow[],
  options?: {
    readonly readColumnIds?: string[][];
    readonly addRow?: NonNullable<BaseRowWindowSource['operations']>['addRow'];
  }
): BaseRowWindowSource {
  return {
    async groups() {
      return {
        groups: [{ key: 'st_todo', count: rows.length }],
        version: { dataRevision: 1, definitionRevision: 1, orderRevision: 1 },
      };
    },
    async readWindow(req) {
      options?.readColumnIds?.push([...req.columnIds]);
      const start = req.window.kind === 'range' ? req.window.start : 0;
      const limit = req.window.limit;
      return {
        start,
        rows: rows.slice(start, start + limit).map(row => {
          const cells: Record<string, BaseWindowRow['cells'][string]> = {};
          for (const id of req.columnIds) cells[id] = row.cells[id] ?? null;
          return { ...row, cells };
        }),
        nextCursor: null,
      };
    },
    async count() {
      return rows.length;
    },
    async locate() {
      return rows.length ? 0 : null;
    },
    subscribe() {
      return () => {};
    },
    async writeCell() {
      return { ok: true, result: { rowId: rows[0]?.rowId ?? 'r0', columnId: 'c_stage', version: 2 } };
    },
    ...(options?.addRow
      ? {
          operations: {
            addRow: options.addRow,
            writeCells: async () => ({ ok: false, code: 'unsupported', message: 'stub', cells: [] }),
            deleteRow: async () => ({ ok: false, code: 'unsupported', message: 'stub' }),
            moveRow: async () => ({ ok: false, code: 'unsupported', message: 'stub' }),
            saveViewColumns: async () => ({ ok: false, code: 'unsupported', message: 'stub' }),
          },
        }
      : {}),
  };
}

const addRowCalls: Parameters<NonNullable<NonNullable<BaseRowWindowSource['operations']>['addRow']>>[0][] = [];

describe('BaseBoardView record title rule', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    addRowCalls.length = 0;
  });

  it('uses the first text column as card title when the view starts with a select, keeps that select configurable, and writes new card title into the title column', async () => {
    const restoreViewport = viewport();
    const columns: readonly BaseGridColumn[] = [
      {
        id: 'c_stage',
        label: '阶段',
        type: 'select',
        width: 120,
        options: [
          { id: 'p1', name: 'P1' },
          { id: 'p2', name: 'P2' },
        ],
      },
      { id: 'c_title', label: '标题', type: 'text', width: 200 },
      {
        id: 'c_group',
        label: '状态',
        type: 'status',
        width: 120,
        options: [{ id: 'st_todo', name: '待办', category: 'todo', color: 'gray' }],
      },
      { id: 'c_budget', label: '预算', type: 'number', width: 110 },
    ];
    const rows: readonly BaseWindowRow[] = [
      {
        rowId: 'r0',
        version: 1,
        cells: { c_stage: 'p1', c_title: '正式标题', c_group: 'st_todo', c_budget: 100 },
      },
    ];
    const addRow = vi.fn(async (request: Parameters<NonNullable<NonNullable<BaseRowWindowSource['operations']>['addRow']>>[0]) => {
      addRowCalls.push(request);
      return { ok: true as const, result: { rowId: 'r_new', version: 1 } };
    });
    const source = createBoardSource(rows, { addRow });
    const table: BaseGridTableSource = {
      source,
      containerId: 'tbl_board_title',
      columnIds: columns.map(column => column.id),
      sorts: [],
    };
    const host = document.createElement('div');
    document.body.appendChild(host);
    const app = createApp({
      render: () =>
        h(BaseBoardView, {
          table,
          columns,
          titleColumnId: 'c_title',
          groupColumnId: 'c_group',
          cardColumnIds: columns.map(column => column.id),
        }),
    });
    app.provide(SHARED_COMPONENT_LOCALIZATION_PORT_KEY, {
      message: (_key, fallback) => fallback,
    });

    try {
      app.mount(host);
      await nextTick();
      await vi.waitFor(() => {
        expect(host.querySelector('[data-board-card-row-id="r0"]')).not.toBeNull();
      });

      const card = host.querySelector<HTMLElement>('[data-board-card-row-id="r0"]')!;
      expect(card.querySelector('button')?.textContent?.trim()).toBe('正式标题');
      expect(card.querySelector('[data-board-card-field="c_title"]')).toBeNull();
      expect(card.querySelector('[data-board-card-field="c_stage"]')).not.toBeNull();
      expect(card.querySelector('[data-board-card-field="c_budget"]')).not.toBeNull();

      host.querySelector<HTMLButtonElement>('[data-board-fields-trigger="true"]')?.click();
      await nextTick();
      expect(document.body.querySelector('[data-board-field-toggle="c_title"]')).toBeNull();
      expect(document.body.querySelector('[data-board-field-toggle="c_stage"]')).not.toBeNull();
      expect(document.body.querySelector('[data-board-field-toggle="c_budget"]')).not.toBeNull();

      host.querySelector<HTMLButtonElement>('[data-board-lane-add-key="s:st_todo"]')?.click();
      await nextTick();
      const input = host.querySelector<HTMLInputElement>(
        '[data-board-lane-composer-key="s:st_todo"] input'
      )!;
      input.value = '新卡标题';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      await vi.waitFor(() => expect(addRow).toHaveBeenCalledTimes(1));
      expect(addRowCalls[0]?.cells).toEqual({
        c_group: 'st_todo',
        c_title: '新卡标题',
      });
    } finally {
      app.unmount();
      host.remove();
      restoreViewport();
    }
  });

  it('shows a hidden title column on cards and requests it from the row window', async () => {
    const restoreViewport = viewport();
    const visibleColumns: readonly BaseGridColumn[] = [
      {
        id: 'c_stage',
        label: '阶段',
        type: 'select',
        width: 120,
        options: [{ id: 'p1', name: 'P1' }],
      },
      { id: 'c_budget', label: '预算', type: 'number', width: 110 },
      {
        id: 'c_group',
        label: '状态',
        type: 'status',
        width: 120,
        options: [{ id: 'st_todo', name: '待办', category: 'todo', color: 'gray' }],
      },
    ];
    const hiddenTitle: BaseGridColumn = {
      id: 'c_title',
      label: '标题',
      type: 'text',
      width: 200,
    };
    const columns = [...visibleColumns, hiddenTitle];
    const rows: readonly BaseWindowRow[] = [
      {
        rowId: 'r0',
        version: 1,
        cells: { c_stage: 'p1', c_budget: 100, c_group: 'st_todo', c_title: '隐藏标题值' },
      },
    ];
    const readColumnIds: string[][] = [];
    const source = createBoardSource(rows, { readColumnIds });
    const table: BaseGridTableSource = {
      source,
      containerId: 'tbl_board_hidden_title',
      columnIds: visibleColumns.map(column => column.id),
      hiddenColumns: [hiddenTitle],
      sorts: [],
    };
    const host = document.createElement('div');
    document.body.appendChild(host);
    const app = createApp({
      render: () =>
        h(BaseBoardView, {
          table,
          columns,
          titleColumnId: 'c_title',
          groupColumnId: 'c_group',
          cardColumnIds: visibleColumns.map(column => column.id),
        }),
    });
    app.provide(SHARED_COMPONENT_LOCALIZATION_PORT_KEY, {
      message: (_key, fallback) => fallback,
    });

    try {
      app.mount(host);
      await nextTick();
      await vi.waitFor(() => {
        expect(host.querySelector('[data-board-card-row-id="r0"]')).not.toBeNull();
      });

      const card = host.querySelector<HTMLElement>('[data-board-card-row-id="r0"]')!;
      expect(card.querySelector('button')?.textContent?.trim()).toBe('隐藏标题值');
      expect(card.querySelector('[data-board-card-field="c_title"]')).toBeNull();
      expect(card.querySelector('[data-board-card-field="c_stage"]')).not.toBeNull();
      expect(readColumnIds.some(ids => ids.includes('c_title'))).toBe(true);
    } finally {
      app.unmount();
      host.remove();
      restoreViewport();
    }
  });
});

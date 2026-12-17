// @vitest-environment jsdom
import { SHARED_COMPONENT_LOCALIZATION_PORT_KEY } from '@linnya/renderer-ui/localization';
import type { BaseRowWindowSource, BaseWindowRow } from '@plugin/base/shared';
import { createApp, h, nextTick } from 'vue';
import { describe, expect, it, vi } from 'vitest';
import type { BaseGridColumn, BaseGridTableSource } from '../../grid';
import { readRowsByQuery } from '../../rowWindowTransport/queryRowReader';
import BaseRecordDetailPanel from './BaseRecordDetailPanel.vue';

function createDetailSource(
  rows: readonly BaseWindowRow[],
  readColumnIds?: string[][]
): BaseRowWindowSource {
  return {
    async readWindow(req) {
      readColumnIds?.push([...req.columnIds]);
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
    async locate(_query, rowId) {
      return rows.findIndex(row => row.rowId === rowId) >= 0
        ? rows.findIndex(row => row.rowId === rowId)
        : null;
    },
    subscribe() {
      return () => {};
    },
    async writeCell(req) {
      return { ok: true, result: { rowId: req.rowId, columnId: req.columnId, version: 2 } };
    },
  };
}

describe('BaseRecordDetailPanel record title rule', () => {
  it('shows a hidden title column once at the top and does not repeat it in body or hidden fields', async () => {
    const visibleColumns: readonly BaseGridColumn[] = [
      {
        id: 'c_stage',
        label: '阶段',
        type: 'select',
        width: 120,
        options: [{ id: 'p1', name: 'P1' }],
      },
      { id: 'c_budget', label: '预算', type: 'number', width: 110 },
    ];
    const hiddenTitle: BaseGridColumn = {
      id: 'c_title',
      label: '标题',
      type: 'text',
      width: 200,
    };
    const hiddenNote: BaseGridColumn = {
      id: 'c_note',
      label: '备注',
      type: 'text',
      width: 160,
    };
    const rows: readonly BaseWindowRow[] = [
      {
        rowId: 'r0',
        version: 1,
        cells: {
          c_stage: 'p1',
          c_budget: 100,
          c_title: '隐藏标题值',
          c_note: '隐藏备注',
        },
      },
    ];
    const readColumnIds: string[][] = [];
    const table: BaseGridTableSource = {
      source: createDetailSource(rows, readColumnIds),
      containerId: 'tbl_detail_title',
      columnIds: visibleColumns.map(column => column.id),
      hiddenColumns: [hiddenTitle, hiddenNote],
    };
    const host = document.createElement('div');
    document.body.appendChild(host);
    const app = createApp({
      render: () =>
        h(BaseRecordDetailPanel, {
          table,
          tableRows: readRowsByQuery(table.source),
          rowId: 'r0',
          columns: visibleColumns,
          hiddenColumns: [hiddenTitle, hiddenNote],
          titleColumnId: 'c_title',
        }),
    });
    app.provide(SHARED_COMPONENT_LOCALIZATION_PORT_KEY, {
      message: (_key, fallback) => fallback,
    });

    try {
      app.mount(host);
      await nextTick();
      await vi.waitFor(() => {
        expect(host.querySelector('[data-detail-title="true"]')?.textContent?.trim()).toBe(
          '隐藏标题值'
        );
      });

      const panel = host.querySelector<HTMLElement>('[data-record-detail-panel="true"]')!;
      expect(panel.querySelector('[data-detail-field-id="c_title"]')).toBeNull();
      expect(panel.querySelector('[data-detail-field-id="c_budget"]')).not.toBeNull();
      expect(readColumnIds.some(ids => ids.includes('c_title'))).toBe(true);

      const hiddenToggle = panel.querySelector<HTMLButtonElement>(
        '[data-detail-hidden-toggle="true"]'
      )!;
      expect(hiddenToggle.textContent).toContain('1 个隐藏字段');
      hiddenToggle.click();
      await nextTick();
      expect(panel.querySelector('[data-detail-field-id="c_note"]')).not.toBeNull();
      expect(panel.querySelector('[data-detail-field-id="c_title"]')).toBeNull();
    } finally {
      app.unmount();
      host.remove();
    }
  });

  it('falls back to the first view column when the table has no text column', async () => {
    const columns: readonly BaseGridColumn[] = [
      {
        id: 'c_stage',
        label: '阶段',
        type: 'select',
        width: 120,
        options: [{ id: 'p1', name: 'P1' }],
      },
      { id: 'c_budget', label: '预算', type: 'number', width: 110 },
    ];
    const rows: readonly BaseWindowRow[] = [
      { rowId: 'r0', version: 1, cells: { c_stage: 'p1', c_budget: 100 } },
    ];
    const table: BaseGridTableSource = {
      source: createDetailSource(rows),
      containerId: 'tbl_detail_no_text',
      columnIds: columns.map(column => column.id),
    };
    const host = document.createElement('div');
    document.body.appendChild(host);
    const app = createApp({
      render: () =>
        h(BaseRecordDetailPanel, {
          table,
          tableRows: readRowsByQuery(table.source),
          rowId: 'r0',
          columns,
          titleColumnId: 'c_stage',
        }),
    });
    app.provide(SHARED_COMPONENT_LOCALIZATION_PORT_KEY, {
      message: (_key, fallback) => fallback,
    });

    try {
      app.mount(host);
      await nextTick();
      await vi.waitFor(() => {
        expect(host.querySelector('[data-detail-title="true"]')?.textContent?.trim()).toBe('P1');
      });
      const panel = host.querySelector<HTMLElement>('[data-record-detail-panel="true"]')!;
      expect(panel.querySelector('[data-detail-field-id="c_stage"]')).toBeNull();
      expect(panel.querySelector('[data-detail-field-id="c_budget"]')).not.toBeNull();
    } finally {
      app.unmount();
      host.remove();
    }
  });
});

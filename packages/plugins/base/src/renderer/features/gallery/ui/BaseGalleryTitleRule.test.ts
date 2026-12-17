// @vitest-environment jsdom
import { SHARED_COMPONENT_LOCALIZATION_PORT_KEY } from '@linnya/renderer-ui/localization';
import type { BaseRowWindowSource, BaseWindowRow } from '@plugin/base/shared';
import { createApp, h, nextTick } from 'vue';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BaseGridColumn, BaseGridTableSource } from '../../grid';
import BaseGalleryView from './BaseGalleryView.vue';

function viewport() {
  const spies = [
    vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(640),
    vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(1080),
  ];
  return () => spies.forEach(spy => spy.mockRestore());
}

function createGallerySource(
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
    async locate() {
      return 0;
    },
    subscribe() {
      return () => {};
    },
    async writeCell() {
      return { ok: true, result: { rowId: rows[0]?.rowId ?? 'r0', columnId: 'c_stage', version: 2 } };
    },
  };
}

describe('BaseGalleryView record title rule', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('shows a hidden title column, keeps the first select column configurable, and excludes the title from card fields', async () => {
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
        cells: { c_stage: 'p1', c_budget: 100, c_title: '隐藏标题值' },
      },
    ];
    const readColumnIds: string[][] = [];
    const table: BaseGridTableSource = {
      source: createGallerySource(rows, readColumnIds),
      containerId: 'tbl_gallery_title',
      columnIds: visibleColumns.map(column => column.id),
      hiddenColumns: [hiddenTitle],
    };
    const host = document.createElement('div');
    document.body.appendChild(host);
    const app = createApp({
      render: () =>
        h(BaseGalleryView, {
          table,
          columns,
          titleColumnId: 'c_title',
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
        expect(host.querySelector('[data-gallery-card-row-id="r0"]')).not.toBeNull();
      });

      const card = host.querySelector<HTMLElement>('[data-gallery-card-row-id="r0"]')!;
      expect(card.querySelector('.base-gallery__title')?.textContent?.trim()).toBe('隐藏标题值');
      expect(card.querySelector('[data-gallery-card-field="c_title"]')).toBeNull();
      expect(card.querySelector('[data-gallery-card-field="c_stage"]')).not.toBeNull();
      expect(card.querySelector('[data-gallery-card-field="c_budget"]')).not.toBeNull();
      expect(readColumnIds.some(ids => ids.includes('c_title'))).toBe(true);

      host.querySelector<HTMLButtonElement>('[data-gallery-fields-trigger="true"]')?.click();
      await nextTick();
      expect(document.body.querySelector('[data-gallery-field-toggle="c_title"]')).toBeNull();
      expect(document.body.querySelector('[data-gallery-field-toggle="c_stage"]')).not.toBeNull();
    } finally {
      app.unmount();
      host.remove();
      restoreViewport();
    }
  });

  it('falls back to the first view column when the table has no text column', async () => {
    const restoreViewport = viewport();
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
      source: createGallerySource(rows),
      containerId: 'tbl_gallery_no_text',
      columnIds: columns.map(column => column.id),
    };
    const host = document.createElement('div');
    document.body.appendChild(host);
    const app = createApp({
      render: () =>
        h(BaseGalleryView, {
          table,
          columns,
          titleColumnId: 'c_stage',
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
        expect(host.querySelector('[data-gallery-card-row-id="r0"]')).not.toBeNull();
      });

      const card = host.querySelector<HTMLElement>('[data-gallery-card-row-id="r0"]')!;
      expect(card.querySelector('.base-gallery__title')?.textContent?.trim()).toBe('P1');
      expect(card.querySelector('[data-gallery-card-field="c_stage"]')).toBeNull();
      expect(card.querySelector('[data-gallery-card-field="c_budget"]')).not.toBeNull();
    } finally {
      app.unmount();
      host.remove();
      restoreViewport();
    }
  });
});

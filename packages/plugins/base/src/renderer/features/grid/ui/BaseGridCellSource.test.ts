// @vitest-environment jsdom
import type { BaseRowWindowSource, BaseWindowRow } from '@plugin/base/shared';
import { createApp, h, nextTick } from 'vue';
import { describe, expect, it, vi } from 'vitest';
import type { BaseGridColumn } from '../definitions/gridTypes';
import BaseGrid from './BaseGrid.vue';

function createSourceWithCellSources(rows: readonly BaseWindowRow[]): BaseRowWindowSource {
  return {
    async readWindow(req) {
      const start = req.window.kind === 'range' ? req.window.start : 0;
      return { start, rows: rows.slice(start, start + req.window.limit), nextCursor: null };
    },
    async count() {
      return rows.length;
    },
    async locate(_q, rowId) {
      const idx = rows.findIndex(r => r.rowId === rowId);
      return idx >= 0 ? idx : null;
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
}

describe('BaseGrid cell source hover indicator', () => {
  it('shows cell source badge only on hovered cells with source data and never occupies permanent space', async () => {
    const rows: readonly BaseWindowRow[] = [
      {
        rowId: 'r0',
        version: 1,
        cells: { c0: '人工标题', c1: 1200, c2: '无来源格' },
        sources: {
          c0: { kind: 'user' },
          c1: { kind: 'run', runId: 'run_import_7' },
          c2: null,
        },
      },
    ];
    const columns: readonly BaseGridColumn[] = [
      { id: 'c0', label: '标题', type: 'text', width: 180 },
      { id: 'c1', label: '金额', type: 'number', width: 120 },
      { id: 'c2', label: '备注', type: 'text', width: 140 },
    ];

    const host = document.createElement('div');
    document.body.appendChild(host);
    const app = createApp({
      render: () =>
        h(BaseGrid, {
          table: {
            source: createSourceWithCellSources(rows),
            containerId: 'tbl_src',
            columnIds: ['c0', 'c1', 'c2'],
            sorts: [],
          },
          columns,
        }),
    });

    try {
      vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(300);
      vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(800);
      vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(300);
      vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(800);
      vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({
        x: 0,
        y: 0,
        top: 0,
        left: 0,
        right: 800,
        bottom: 300,
        width: 800,
        height: 300,
        toJSON: () => ({}),
      });
      app.mount(host);
      await nextTick();

      await vi.waitFor(() => {
        expect(host.querySelector('.base-grid__cell[data-column-id="c1"]')).not.toBeNull();
      });

      // 未悬停时全表零来源徽标（不常驻占位）。
      expect(host.querySelectorAll('[data-cell-source="true"]')).toHaveLength(0);

      // 悬停 c1（run 来源）：显示 Agent 徽标与完整 runId 提示。
      const c1 = host.querySelector<HTMLElement>('.base-grid__cell[data-column-id="c1"]')!;
      c1.dispatchEvent(new MouseEvent('mousemove', { bubbles: true }));
      await nextTick();
      const badgeRun = c1.querySelector<HTMLElement>('[data-cell-source="true"]');
      expect(badgeRun?.dataset.cellSourceKind).toBe('run');
      expect(badgeRun?.getAttribute('data-linnya-tooltip')).toContain('run_import_7');

      // 悬停 c2（来源为 null）：不渲染来源徽标。
      const c2 = host.querySelector<HTMLElement>('.base-grid__cell[data-column-id="c2"]')!;
      c2.dispatchEvent(new MouseEvent('mousemove', { bubbles: true }));
      await nextTick();
      expect(host.querySelectorAll('[data-cell-source="true"]')).toHaveLength(0);

      // 悬停冻结首列 c0（user 来源）：显示人工徽标；鼠标离开表体后消失。
      const c0 = host.querySelector<HTMLElement>('.base-grid__cell[data-column-id="c0"]')!;
      c0.dispatchEvent(new MouseEvent('mousemove', { bubbles: true }));
      await nextTick();
      expect(c0.querySelector<HTMLElement>('[data-cell-source="true"]')?.dataset.cellSourceKind).toBe(
        'user'
      );

      host
        .querySelector<HTMLElement>('.base-grid__body')
        ?.dispatchEvent(new MouseEvent('mouseleave', { bubbles: false }));
      await nextTick();
      expect(host.querySelectorAll('[data-cell-source="true"]')).toHaveLength(0);
    } finally {
      app.unmount();
      host.remove();
      vi.restoreAllMocks();
    }
  });
});

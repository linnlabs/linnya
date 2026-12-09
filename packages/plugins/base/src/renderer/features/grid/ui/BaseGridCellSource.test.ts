// @vitest-environment jsdom
import type { BaseRowWindowSource, BaseWindowRow } from '@plugin/base/shared';
import { createApp, h, nextTick, shallowRef } from 'vue';
import { describe, expect, it, vi } from 'vitest';
import type { BaseGridColumn } from '../definitions/gridTypes';
import BaseGrid from './BaseGrid.vue';
import { agentReviewMarkerKey } from '../../agentReview/definitions/agentReview';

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

describe('BaseGrid cell source dot indicator', () => {
  it('shows only unread review markers and keeps the Agent write tooltip', async () => {
    const now = Date.now();
    const rows: readonly BaseWindowRow[] = [
      {
        rowId: 'r0',
        version: 1,
        cells: {
          c0: '人工标题',
          c1: 1200,
          c2: '无来源格',
          c3: '无时间写入',
          c4: '生成列文本',
          c5: null,
          c6: '   ',
        },
        sources: {
          c0: { kind: 'user', writtenAt: now - 60_000 },
          c1: { kind: 'run', runId: 'run_import_7', writtenAt: now - 12 * 60_000 },
          c2: null,
          c3: { kind: 'run', runId: 'run_legacy' },
          c4: {
            kind: 'generation',
            batchId: 'b1',
            modelId: 'm1',
            settingsRevision: 1,
            inputRevision: 1,
            writtenAt: now - 5 * 60_000,
          },
          c5: { kind: 'run', runId: 'run_clear', writtenAt: now - 30_000 },
          c6: { kind: 'run', runId: 'run_blank', writtenAt: now - 30_000 },
        },
      },
    ];
    const columns: readonly BaseGridColumn[] = [
      { id: 'c0', label: '标题', type: 'text', width: 180 },
      { id: 'c1', label: '金额', type: 'number', width: 120 },
      { id: 'c2', label: '备注', type: 'text', width: 140 },
      { id: 'c3', label: '摘要', type: 'text', width: 140 },
      {
        id: 'c4',
        label: 'AI 摘要',
        type: 'text',
        width: 140,
        generation: {
          revision: 1,
          settings: {
            kind: 'text',
            template: '总结 {{1}}',
            inputColumnIds: ['c0'],
          },
        },
      },
      { id: 'c5', label: '清空格', type: 'text', width: 100 },
      { id: 'c6', label: '空白格', type: 'text', width: 100 },
    ];

    const host = document.createElement('div');
    document.body.appendChild(host);
    const unread = shallowRef<ReadonlyMap<string, number>>(new Map());
    const app = createApp({
      render: () =>
        h(BaseGrid, {
          table: {
            source: createSourceWithCellSources(rows),
            containerId: 'tbl_src',
            columnIds: ['c0', 'c1', 'c2', 'c3', 'c4', 'c5', 'c6'],
            sorts: [],
          },
          columns,
        }),
    });
    app.provide(agentReviewMarkerKey, (rowId, columnId) => rowId === 'r0' && columnId
      ? unread.value.get(columnId)
      : undefined);

    try {
      vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(300);
      vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(1200);
      vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(300);
      vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(1200);
      vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({
        x: 0,
        y: 0,
        top: 0,
        left: 0,
        right: 1200,
        bottom: 300,
        width: 1200,
        height: 300,
        toJSON: () => ({}),
      });
      app.mount(host);
      await nextTick();

      await vi.waitFor(() => {
        expect(host.querySelector('.base-grid__cell[data-column-id="c3"]')).not.toBeNull();
      });

      expect(host.querySelectorAll('[data-cell-source="true"]')).toHaveLength(0);
      unread.value = new Map([['c1', now - 12 * 60_000], ['c5', now - 30_000]]);
      await nextTick();
      expect(host.querySelectorAll('[data-cell-source="true"]')).toHaveLength(2);

      const c0 = host.querySelector<HTMLElement>('.base-grid__cell[data-column-id="c0"]')!;
      const c1 = host.querySelector<HTMLElement>('.base-grid__cell[data-column-id="c1"]')!;
      const c2 = host.querySelector<HTMLElement>('.base-grid__cell[data-column-id="c2"]')!;
      const c3 = host.querySelector<HTMLElement>('.base-grid__cell[data-column-id="c3"]')!;
      const c4 = host.querySelector<HTMLElement>('.base-grid__cell[data-column-id="c4"]')!;
      const c5 = host.querySelector<HTMLElement>('.base-grid__cell[data-column-id="c5"]')!;
      const c6 = host.querySelector<HTMLElement>('.base-grid__cell[data-column-id="c6"]')!;

      // c1 带 writtenAt：悬停提示包含“Agent 写入 · 12 分钟前”；小点标记 aria-hidden 且不写 aria-label，由单元格 aria-describedby 关联来源说明。
      const dot1 = c1.querySelector<HTMLElement>('[data-cell-source="true"]');
      expect(dot1?.dataset.cellSourceKind).toBe('run');
      expect(dot1?.textContent?.trim()).toBe('');
      expect(dot1?.getAttribute('data-linnya-tooltip')).toBe('Agent 写入 · 12 分钟前');
      expect(dot1?.getAttribute('aria-hidden')).toBe('true');
      expect(dot1?.getAttribute('aria-label')).toBeNull();
      const descId1 = c1.getAttribute('aria-describedby');
      expect(descId1).toBeTruthy();
      expect(host.querySelector(`#${descId1}`)?.textContent?.trim()).toBe('Agent 写入 · 12 分钟前');

      expect(c5.querySelector('[data-cell-source="true"]')).not.toBeNull();
      for (const cell of [c0, c2, c3, c4, c6]) {
        expect(cell.querySelector('[data-cell-source="true"]')).toBeNull();
        expect(cell.getAttribute('aria-describedby')).toBeNull();
      }

      // 进入行内编辑态时隐藏来源小点。
      c1.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
      await nextTick();
      expect(c1.querySelector('[data-cell-source="true"]')).toBeNull();
      unread.value = new Map();
      await nextTick();
      expect(host.querySelectorAll('[data-cell-source="true"]')).toHaveLength(0);
    } finally {
      app.unmount();
      host.remove();
      vi.restoreAllMocks();
    }
  });
});

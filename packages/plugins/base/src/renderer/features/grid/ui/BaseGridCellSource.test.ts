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

describe('BaseGrid cell source dot indicator', () => {
  it('shows a corner dot only on run-sourced non-generation cells with HoverTooltip time, hides on user/generation/editing cells', async () => {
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

      // 静止态即只在 kind === 'run' 的非生成列格（c1、c3）渲染 6px 小点，不渲染文字徽标。
      const dots = Array.from(host.querySelectorAll<HTMLElement>('[data-cell-source="true"]'));
      expect(dots).toHaveLength(2);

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

      // c3 无 writtenAt：只写“Agent 写入”，同样通过 aria-describedby 暴露。
      const dot3 = c3.querySelector<HTMLElement>('[data-cell-source="true"]');
      expect(dot3?.getAttribute('data-linnya-tooltip')).toBe('Agent 写入');
      expect(dot3?.getAttribute('aria-hidden')).toBe('true');
      expect(dot3?.getAttribute('aria-label')).toBeNull();
      const descId3 = c3.getAttribute('aria-describedby');
      expect(descId3).toBeTruthy();
      expect(host.querySelector(`#${descId3}`)?.textContent?.trim()).toBe('Agent 写入');

      // 人写的 c0、空来源 c2、生成列 c4 以及 Agent 清空/空白格 c5/c6 均不出现来源小点且不挂 aria-describedby。
      for (const cell of [c0, c2, c4, c5, c6]) {
        cell.dispatchEvent(new MouseEvent('mousemove', { bubbles: true }));
        await nextTick();
        expect(cell.querySelector('[data-cell-source="true"]')).toBeNull();
        expect(cell.getAttribute('aria-describedby')).toBeNull();
      }

      // 进入行内编辑态时隐藏来源小点。
      c1.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
      await nextTick();
      expect(c1.querySelector('[data-cell-source="true"]')).toBeNull();
    } finally {
      app.unmount();
      host.remove();
      vi.restoreAllMocks();
    }
  });
});

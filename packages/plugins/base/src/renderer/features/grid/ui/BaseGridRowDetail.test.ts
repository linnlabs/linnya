// @vitest-environment jsdom
import type { BaseRowWindowSource, BaseWindowRow } from '@plugin/base/shared';
import { createApp, h, nextTick } from 'vue';
import { describe, expect, it, vi } from 'vitest';
import type { BaseGridColumn } from '../definitions/gridTypes';
import BaseGrid from './BaseGrid.vue';

function createSimpleSource(rows: readonly BaseWindowRow[]): BaseRowWindowSource {
  return {
    async readWindow(req) {
      const start = req.window.kind === 'range' ? req.window.start : 0;
      return {
        start,
        rows: rows.slice(start, start + req.window.limit),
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

async function flushUi(): Promise<void> {
  for (let i = 0; i < 6; i += 1) {
    await Promise.resolve();
    await nextTick();
  }
}

describe('BaseGrid row detail expand trigger', () => {
  it('emits openRowDetail with rowId on active or hovered row click without opening inline editor', async () => {
    const rows: readonly BaseWindowRow[] = [
      { rowId: 'rec_alpha', version: 1, cells: { c0: '第一章大纲', c1: 100 } },
      { rowId: 'rec_beta', version: 1, cells: { c0: '第二章大纲', c1: 200 } },
      { rowId: 'rec_gamma', version: 1, cells: { c0: '第三章大纲', c1: 300 } },
    ];
    const columns: readonly BaseGridColumn[] = [
      { id: 'c0', label: '标题', type: 'text', width: 200 },
      { id: 'c1', label: '字数', type: 'number', width: 120 },
    ];
    const emitted: string[] = [];

    const host = document.createElement('div');
    document.body.appendChild(host);
    const app = createApp({
      render: () =>
        h(BaseGrid, {
          table: {
            source: createSimpleSource(rows),
            containerId: 'tbl_1',
            columnIds: ['c0', 'c1'],
            sorts: [],
          },
          columns,
          onOpenRowDetail: (rowId: string) => {
            emitted.push(rowId);
          },
        }),
    });

    try {
      // jsdom 不执行布局，给虚拟网格一个真实可用的视口尺寸。
      vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(300);
      vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(600);
      app.mount(host);
      await flushUi();

      // 静止态不占列宽、不露出展开按钮；悬停第 1 行后在标题格右端浮出展开按钮，点击发出 rec_alpha 且不进入就地编辑。
      expect(
        host.querySelector('[data-row-action="expand-detail"][data-row-id="rec_alpha"]')
      ).toBeNull();
      const row0El = await vi.waitFor(() => {
        const el = host.querySelector<HTMLElement>('.base-grid__row[data-row-index="0"]');
        expect(el).not.toBeNull();
        return el!;
      });
      row0El.dispatchEvent(new MouseEvent('mousemove', { bubbles: true }));
      await flushUi();
      const row0Btn = host.querySelector<HTMLButtonElement>(
        '[data-row-action="expand-detail"][data-row-id="rec_alpha"]'
      );
      expect(row0Btn).not.toBeNull();
      row0Btn!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
      row0Btn!.click();
      await flushUi();
      expect(emitted).toEqual(['rec_alpha']);
      expect(host.querySelector('.base-grid__editor-input')).toBeNull();

      // 悬停第 3 行（index=2）后应露出 rec_gamma 的展开按钮，点击发出 rec_gamma。
      const row2El = host.querySelector<HTMLElement>('.base-grid__row[data-row-index="2"]');
      expect(row2El).not.toBeNull();
      row2El?.dispatchEvent(new MouseEvent('mousemove', { bubbles: true }));
      await flushUi();
      const row2Btn = host.querySelector<HTMLButtonElement>(
        '[data-row-action="expand-detail"][data-row-id="rec_gamma"]'
      );
      expect(row2Btn).not.toBeNull();
      row2Btn?.click();
      await flushUi();
      expect(emitted).toEqual(['rec_alpha', 'rec_gamma']);

      // 双击第 1 行标题格进入就地编辑后，该行展开按钮应隐藏以免遮挡输入框。
      const row0Cell = host.querySelector<HTMLElement>(
        '.base-grid__cell[data-row-index="0"][data-column-id="c0"]'
      );
      row0Cell?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
      await flushUi();
      expect(host.querySelector('.base-grid__editor-input')).not.toBeNull();
      expect(
        host.querySelector('[data-row-action="expand-detail"][data-row-id="rec_alpha"]')
      ).toBeNull();
    } finally {
      app.unmount();
      host.remove();
      vi.restoreAllMocks();
    }
  });
});

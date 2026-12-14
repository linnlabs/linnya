// @vitest-environment jsdom
import type { BaseRowWindowSource, BaseWindowRow } from '@plugin/base/shared';
import { createApp, h, nextTick } from 'vue';
import { describe, expect, it, vi } from 'vitest';
import type { BaseGridColumn } from '../definitions/gridTypes';
import { DEFAULT_GRID_CELL_EDITOR_REGISTRY } from '../functions/cellEditors';
import BaseGrid from './BaseGrid.vue';

function createFormalShapeSource(rows: readonly BaseWindowRow[]): BaseRowWindowSource {
  return {
    layoutTarget: { viewId: 'v1', expectedLayoutRevision: 1 },
    operations: {
      addRow: async () => ({ ok: true, result: { rowId: 'r_new', version: 1 } }),
      deleteRow: async req => ({ ok: true, result: { rowId: req.rowId, version: req.expectedVersion + 1 } }),
      moveRow: async req => ({ ok: true, result: { rowId: req.rowId, version: req.expectedVersion + 1 } }),
      writeCells: async () => ({ ok: true, result: [] }),
      saveViewColumns: async () => ({ ok: true, result: { viewId: 'v1', revision: 2 } }),
    },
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

describe('BaseGrid formal page prop contract', () => {
  it('consumes table.hiddenColumns, column options/multiline, invalidReferences, and degrades cleanly without optional host callbacks', async () => {
    const rows: readonly BaseWindowRow[] = [
      {
        rowId: 'r0',
        version: 1,
        cells: {
          title: '核心场景',
          status: 'st_doing',
          img: { kind: 'assets', assetIds: ['a1'], selectedAssetId: 'a1' },
          rel: { kind: 'relation', targets: [{ kind: 'record', id: 'rec_1' }] },
        },
        presentation: {
          rel: {
            text: '目标记录（已移入回收站）',
            sortKey: null,
            relationItems: [
              { kind: 'record', id: 'rec_1', title: '目标记录（已移入回收站）', inTrash: true },
            ],
          },
        },
      },
    ];
    const columns: readonly BaseGridColumn[] = [
      { id: 'title', label: '标题', type: 'text', width: 160, tagId: 't1', settings: { multiline: true } },
      {
        id: 'status',
        label: '状态',
        type: 'status',
        width: 120,
        tagId: 't1',
        options: [{ id: 'st_doing', name: '进行中', category: 'doing', color: 'blue' }],
      },
      { id: 'img', label: '图片', type: 'image', width: 100, tagId: 't1' },
      { id: 'rel', label: '关联', type: 'relation', width: 180, tagId: 't1' },
    ];
    const hiddenColumns: readonly BaseGridColumn[] = [
      { id: 'notes', label: '备注', type: 'text', width: 140, tagId: 't1' },
    ];

    // 模拟正式页只通过 table 对象传递 hiddenColumns 与 invalidReferences，不传 searchRelationTargets / resolveAssetUrl。
    const host = document.createElement('div');
    document.body.appendChild(host);
    const app = createApp({
      render: () =>
        h(BaseGrid, {
          table: {
            source: createFormalShapeSource(rows),
            containerId: 'tbl_formal',
            columnIds: columns.map(c => c.id),
            sorts: [],
            hiddenColumns,
            invalidReferences: [{ columnId: 'deleted_col', label: '已删列', usage: 'filter' }],
          },
          columns,
          editorRegistry: DEFAULT_GRID_CELL_EDITOR_REGISTRY,
        }),
    });

    try {
      vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(320);
      vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(900);
      vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(320);
      vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(900);
      vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({
        x: 0,
        y: 0,
        top: 0,
        left: 0,
        right: 900,
        bottom: 320,
        width: 900,
        height: 320,
        toJSON: () => ({}),
      });
      app.mount(host);
      await nextTick();

      await vi.waitFor(() => {
        expect(host.querySelector('[data-status-category="doing"]')).not.toBeNull();
      });
      // 状态列消费 options 显示图形与名称
      expect(
        host.querySelector('.base-grid__cell[data-column-id="status"]')?.textContent?.trim()
      ).toBe('进行中');
      // 关系列保留宿主完整显示文字且标出回收站态
      const relCell = host.querySelector('.base-grid__cell[data-column-id="rel"]');
      expect(relCell?.textContent?.trim()).toBe('目标记录（已移入回收站）');
      expect(relCell?.querySelector('[data-in-trash="true"]')).not.toBeNull();
      // 未传 resolveAssetUrl 时图片列回退显示占位图标而不报错
      expect(host.querySelector('.base-grid__thumb-fallback')).not.toBeNull();
      // 恢复隐藏列统一只走工具栏「显示的列」，表头末尾不再重复挂隐藏列眼睛按钮；只读无新建列端口时也不出现假「+」
      expect(host.querySelector('[data-col-action="restore-hidden"]')).toBeNull();
      expect(host.querySelector('[data-header-add-column-cell="true"]')).toBeNull();
      // table.invalidReferences 渲染顶部状态提示
      expect(host.querySelector('[data-invalid-references="true"]')).not.toBeNull();
    } finally {
      app.unmount();
      host.remove();
      vi.restoreAllMocks();
    }
  });
});

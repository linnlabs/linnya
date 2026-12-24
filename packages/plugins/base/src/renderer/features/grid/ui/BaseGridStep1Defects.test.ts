// @vitest-environment jsdom
import '../../../shared/testkit/workspaceNotifications';
import { readRowsByQuery } from '../../rowWindowTransport/queryRowReader';
import type { JsonValue } from '@app/schemas';
import { SHARED_COMPONENT_LOCALIZATION_PORT_KEY } from '@linnya/renderer-ui/localization';
import type { BaseRowWindowSource, BaseWindowRow } from '@plugin/base/shared';
import fs from 'node:fs';
import path from 'node:path';
import { createApp, h, nextTick } from 'vue';
import { describe, expect, it, vi } from 'vitest';
import type { BaseGridColumn, BaseGridTableSource } from '../definitions/gridTypes';
import { appendAssetsToValue } from '../functions/cellValueParsing';
import BaseGrid from './BaseGrid.vue';
import BaseGridColumnDialogs from './BaseGridColumnDialogs.vue';
import { BaseRecordDetailPanel } from '../../recordDetail';

function createEditableImageAndCheckboxSource(initialRows: readonly BaseWindowRow[]) {
  const rows = initialRows.map(r => ({ ...r, cells: { ...r.cells } }));
  const writes: { rowId: string; columnId: string; value: JsonValue }[] = [];
  const listeners = new Set<(c: { containerId: string; rowId: string; version: number }) => void>();

  const source: BaseRowWindowSource = {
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
    subscribe(_id, listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    async writeCell(req) {
      writes.push({ rowId: req.rowId, columnId: req.columnId, value: req.value });
      const hit = rows.find(r => r.rowId === req.rowId);
      if (!hit) return { ok: false, code: 'not_found', message: 'missing' };
      hit.version += 1;
      hit.cells = { ...hit.cells, [req.columnId]: req.value };
      for (const l of listeners) l({ containerId: req.containerId, rowId: hit.rowId, version: hit.version });
      return { ok: true, result: { rowId: hit.rowId, columnId: req.columnId, version: hit.version } };
    },
  };

  return { source, writes, rows };
}

describe('Step 1 legacy defects verification', () => {
  it('appendAssetsToValue 从空格首次加图自动选首张，后续追加不覆盖已有选定封面', () => {
    const first = appendAssetsToValue(null, ['img_1']);
    expect(first).toEqual({ kind: 'assets', assetIds: ['img_1'], selectedAssetId: 'img_1' });

    const appended = appendAssetsToValue(
      { kind: 'assets', assetIds: ['img_1'], selectedAssetId: 'img_1' },
      ['img_2', 'img_1', 'img_3']
    );
    expect(appended).toEqual({
      kind: 'assets',
      assetIds: ['img_1', 'img_2', 'img_3'],
      selectedAssetId: 'img_1',
    });
  });

  it('网格与详情面板的空图片格均可直接开始加图，且勾选框经公开 classNames.root 工作', async () => {
    if (typeof globalThis.CSS === 'undefined' || typeof globalThis.CSS.escape !== 'function') {
      Object.defineProperty(globalThis, 'CSS', {
        configurable: true,
        value: { escape: (v: string) => v.replace(/["\\]/g, '\\$&') },
      });
    }
    const columns: readonly BaseGridColumn[] = [
      { id: 'c0', label: '标题', type: 'text', width: 160 },
      { id: 'c1', label: '已审核', type: 'checkbox', width: 90 },
      { id: 'c2', label: '图片', type: 'image', width: 140 },
    ];
    const fixture = createEditableImageAndCheckboxSource([
      { rowId: 'r0', version: 1, cells: { c0: '分镜 A', c1: false, c2: null } },
      { rowId: 'r1', version: 1, cells: { c0: '分镜 B', c1: false, c2: null } },
    ]);

    const table: BaseGridTableSource = {
      source: fixture.source,
      containerId: 'tbl_img',
      columnIds: columns.map(c => c.id),
      resolveAssetUrl: id => `data:image/svg+xml,<svg id="${id}"/>`,
      listProjectImageAssets: async () => [
        { assetId: 'img_a', label: '关键帧 A' },
        { assetId: 'img_b', label: '关键帧 B' },
      ],
      pickImageAssets: async () => ['img_picked'],
    };

    const host = document.createElement('div');
    document.body.appendChild(host);
    const app = createApp({
      render: () => h(BaseGrid, { table, columns, prefetchEnabled: false }),
    });
    app.provide(SHARED_COMPONENT_LOCALIZATION_PORT_KEY, {
      message: (_k, fallback) => fallback,
    });

    try {
      vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(800);
      vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(400);
      vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(800);
      vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(400);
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
      });
      app.mount(host);
      await nextTick();

      await vi.waitFor(() => {
        expect(host.querySelector('[data-row-index="0"][data-column-id="c2"] [data-image-add-trigger="true"]')).not.toBeNull();
      });

      // 勾选框使用公开 classNames.root，且点击可正常切换
      const checkboxRoot = host.querySelector('.base-grid__cell-checkbox-control');
      expect(checkboxRoot).not.toBeNull();
      const checkboxToggle = host.querySelector<HTMLElement>('[data-checkbox-toggle="true"]')!;
      checkboxToggle.dispatchEvent(new MouseEvent('mousedown', { button: 0, bubbles: true }));
      await vi.waitFor(() => {
        expect(fixture.writes.some(w => w.rowId === 'r0' && w.columnId === 'c1' && w.value === true)).toBe(true);
      });

      // 点击网格空图片格的“选择图片”入口直接弹出图片编辑器并可从图库添加
      await vi.waitFor(() => {
        expect(
          host.querySelector('[data-row-index="0"][data-column-id="c2"] [data-image-add-trigger="true"]')
        ).not.toBeNull();
      });
      const addTrigger = host.querySelector<HTMLElement>(
        '[data-row-index="0"][data-column-id="c2"] [data-image-add-trigger="true"]'
      )!;
      addTrigger.dispatchEvent(new MouseEvent('mousedown', { button: 0, bubbles: true }));
      await vi.waitFor(() => {
        expect(document.querySelector('[data-editor-type="image"] [data-image-library-item="img_a"]')).not.toBeNull();
      });
      document.querySelector<HTMLElement>('[data-image-library-item="img_a"]')?.click();
      await vi.waitFor(() => {
        expect(fixture.writes).toContainEqual({
          rowId: 'r0',
          columnId: 'c2',
          value: { kind: 'assets', assetIds: ['img_a'], selectedAssetId: 'img_a' },
        });
      });
    } finally {
      app.unmount();
      host.remove();
      vi.restoreAllMocks();
    }

    // 记录详情面板里同样能从空图片格开始加图（含无外部回调时的资产 ID 回退入口）
    const detailHost = document.createElement('div');
    document.body.appendChild(detailHost);
    const detailTable: BaseGridTableSource = {
      source: fixture.source,
      containerId: 'tbl_img',
      columnIds: columns.map(c => c.id),
      resolveAssetUrl: id => `data:image/svg+xml,<svg id="${id}"/>`,
      pickImageAssets: async () => ['img_from_detail'],
    };
    const detailApp = createApp({
      render: () =>
        h(BaseRecordDetailPanel, {
          table: detailTable,
          tableRows: readRowsByQuery(detailTable.source),
          rowId: 'r1',
          columns,
          titleColumnId: 'c0',
        }),
    });
    detailApp.provide(SHARED_COMPONENT_LOCALIZATION_PORT_KEY, {
      message: (_k, fallback) => fallback,
    });

    try {
      detailApp.mount(detailHost);
      await nextTick();
      await vi.waitFor(() => {
        // 详情里空字段统一显示“未填写”，点字段本身直接进入加图编辑。
        expect(detailHost.querySelector('[data-detail-field-id="c2"] [data-detail-field-empty="true"]')).not.toBeNull();
      });
      detailHost.querySelector<HTMLElement>('[data-detail-value-trigger="c2"]')?.click();
      await vi.waitFor(() => {
        expect(document.querySelector('[data-editor-type="image"] [data-image-pick="true"]')).not.toBeNull();
      });
      document.querySelector<HTMLButtonElement>('[data-image-pick="true"]')?.click();
      await vi.waitFor(() => {
        expect(fixture.writes).toContainEqual({
          rowId: 'r1',
          columnId: 'c2',
          value: { kind: 'assets', assetIds: ['img_from_detail'], selectedAssetId: 'img_from_detail' },
        });
      });
    } finally {
      detailApp.unmount();
      detailHost.remove();
    }
  });

  it('选项编辑弹窗把新增图标放入 #icon 槽位类别选择器定宽，颜色按钮报出当前颜色', async () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const app = createApp({
      render: () =>
        h(BaseGridColumnDialogs, {
          allColumns: [],
          dialog: {
            kind: 'edit',
            focusSection: null,
            column: { id: 'c2', label: '状态', type: 'status', width: 120 },
            draftName: '状态',
            allowSimilarPrompt: false,
            targetKind: 'status',
            previewLoading: false,
            preview: null,
            previewStale: false,
            drafts: [{ key: 'k0', id: 'st_todo', name: '待办', category: 'todo', color: 'gray' }],
            choiceDisplay: 'symbol_text',
            multiline: false,
            decimalPlaces: null,
            useGrouping: false,
            abbreviate: false,
            relationTarget: null,
            relationChoice: null,
            ratingCap: null,
            agentEditable: true,
            unique: false,
            uniqueDuplicates: null,
            uniqueDuplicateTitles: null,
            prefix: '',
            suffix: '',
            typeSettings: {},
            busy: false,
            error: null,
          },
        }),
    });
    app.provide(SHARED_COMPONENT_LOCALIZATION_PORT_KEY, {
      message: (_k, fallback) => fallback,
    });

    try {
      app.mount(host);
      await nextTick();

      const addBtn = document.querySelector<HTMLElement>('[data-option-add="true"]')!;
      expect(addBtn.querySelector('.linnya-ui-button__icon svg')).not.toBeNull();
      expect(addBtn.querySelector('.linnya-ui-button__label svg')).toBeNull();

      const row = document.querySelector<HTMLElement>('[data-option-index="0"]')!;
      expect(row.querySelector('.base-grid__option-name input')).not.toBeNull();
      expect(row.querySelectorAll('.base-grid__option-select')).toHaveLength(1);
      expect(row.querySelector('[data-option-color-select] button')?.getAttribute('aria-label')).toBe('选项颜色：灰色');
    } finally {
      app.unmount();
      host.remove();
    }
  });

  it('baseGridCells.css 不覆盖共享组件内部类 .checkbox-container', () => {
    const cssPath = path.resolve(__dirname, '../styles/baseGridCells.css');
    const cssText = fs.readFileSync(cssPath, 'utf8');
    expect(cssText).not.toContain('.checkbox-container');
  });
});

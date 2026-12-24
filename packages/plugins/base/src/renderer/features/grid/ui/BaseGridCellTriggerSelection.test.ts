// @vitest-environment jsdom
import '../../../shared/testkit/workspaceNotifications';
import { formatHostFileLocator } from '@app/schemas';
import { SHARED_COMPONENT_LOCALIZATION_PORT_KEY } from '@linnya/renderer-ui/localization';
import type { BaseGenerationOperations, BaseRowWindowSource, BaseWindowRow } from '@plugin/base/shared';
import { describe, expect, it, vi } from 'vitest';
import { createApp, h, nextTick, shallowRef } from 'vue';
import { fileLinksRuntimeKey, type FileLinksRuntime } from '../../fileLinks';
import type { BaseGridColumn, BaseGridTableSource } from '../definitions/gridTypes';
import BaseGrid from './BaseGrid.vue';

function createStubFileLinksRuntime(
  statusByPath: Readonly<Record<string, 'pending' | 'ready'>>
): FileLinksRuntime {
  return {
    available: true,
    platform: 'mac',
    pendingBanner: shallowRef(null),
    statusOf(locator) {
      if (statusByPath[locator] === 'ready') {
        return {
          state: 'ready',
          kind: 'file',
          openMode: { state: 'direct' },
          sizeBytes: 1024,
          modifiedAtMs: 1,
        };
      }
      return { state: 'unreachable', reason: 'needs_authorization' };
    },
    bindTransferTarget: () => () => {},
    open: vi.fn(),
    reveal: vi.fn(),
    confirm: vi.fn(),
    confirmColumn: vi.fn(),
    pick: vi.fn(async () => []),
    takeTransfer: vi.fn(async () => []),
    recheck: vi.fn(),
    copyPath: vi.fn(),
    writeCell: vi.fn(async () => true),
    offerRepair: vi.fn(),
    showNotice: vi.fn(),
    pendingCount: () => 0,
    dismissPendingBanner: vi.fn(),
  };
}

describe('BaseGrid interactive cell buttons and links move selection and DOM focus', () => {
  it('moves selection and DOM focus when clicking file popover trigger, confirm button, openable chip, image add/preview triggers, URL link, and AI regenerate button', async () => {
    const spies = [
      vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(1400),
      vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(360),
      vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(1400),
      vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(360),
    ];

    const columns: readonly BaseGridColumn[] = [
      { id: 'c_title', label: '标题', type: 'text', width: 140 },
      { id: 'c_img', label: '配图', type: 'image', width: 140 },
      { id: 'c_img_empty', label: '空图', type: 'image', width: 140 },
      { id: 'c_file_pending', label: '待确认文件', type: 'file', width: 180 },
      { id: 'c_file_ready', label: '可打开文件', type: 'file', width: 160 },
      { id: 'c_url', label: '网址', type: 'url', width: 180 },
      {
        id: 'c_ai',
        label: 'AI 摘要',
        type: 'text',
        width: 160,
        generation: {
          revision: 1,
          settings: { kind: 'text', inputColumnIds: ['c_title'], template: '总结 {{1}}' },
        },
      },
    ];

    const rows: readonly BaseWindowRow[] = [
      {
        rowId: 'r0',
        version: 1,
        cells: {
          c_title: '北岸监测主表',
          c_img: { kind: 'assets', assetIds: ['asset_1'], selectedAssetId: 'asset_1' },
          c_img_empty: null,
          c_file_pending: {
            kind: 'files',
            locators: [formatHostFileLocator('/tmp/spec.pdf')],
          },
          c_file_ready: {
            kind: 'files',
            locators: [formatHostFileLocator('/tmp/openable.pdf')],
          },
          c_url: 'https://example.invalid/station',
          c_ai: '旧摘要',
        },
      },
    ];

    const openExternalUrl = vi.fn();
    const submitGeneration = vi.fn(async () => ({ status: 'started' as const, batchId: 'b1' }));

    const generation: BaseGenerationOperations = {
      configure: async () => ({ revision: 1 }),
      submit: submitGeneration,
      resume: async (_containerId, batchId) => ({ status: 'started', batchId }),
      retry: async (_containerId, batchId) => ({ status: 'started', batchId }),
      progress: async () => ({ state: 'finished', inFlightCount: 0, items: [] }),
      stop: async () => {},
      cancelItem: async () => {},
      release: async () => {},
      stale: async () => ({
        rows: [{ rowId: 'r0', inputsChanged: true, settingsChanged: false }],
        nextOffset: null,
      }),
    };

    const source: BaseRowWindowSource = {
      generation,
      count: async () => rows.length,
      readWindow: async req => {
        const start = req.window.kind === 'range' ? req.window.start : 0;
        return {
          start,
          rows: rows.slice(start, start + req.window.limit),
          nextCursor: null,
        };
      },
      locate: async (_q, rowId) => {
        const idx = rows.findIndex(r => r.rowId === rowId);
        return idx >= 0 ? idx : null;
      },
      writeCell: async req => ({
        ok: true,
        result: { rowId: req.rowId, columnId: req.columnId, version: req.expectedVersion + 1 },
      }),
      subscribe: () => () => {},
    };

    const table: BaseGridTableSource = {
      source,
      containerId: 'tbl_trigger_sel',
      columnIds: columns.map(c => c.id),
      sorts: [],
      resolveAssetUrl: id => (id === 'asset_1' ? 'https://example.invalid/a.png' : null),
      listProjectImageAssets: async () => [{ assetId: 'asset_1', label: 'cover.png' }],
      openExternalUrl,
    };

    const fileRuntime = createStubFileLinksRuntime({
      [formatHostFileLocator('/tmp/spec.pdf')]: 'pending',
      [formatHostFileLocator('/tmp/openable.pdf')]: 'ready',
    });

    const host = document.createElement('div');
    document.body.appendChild(host);
    const app = createApp({
      render: () => h(BaseGrid, { table, columns }),
    });
    app.provide(SHARED_COMPONENT_LOCALIZATION_PORT_KEY, {
      message: (_k: string, fallback: string) => fallback,
    });
    app.provide(fileLinksRuntimeKey, fileRuntime);

    const cell = (colId: string) =>
      host.querySelector<HTMLElement>(`.base-grid__cell[data-row-index="0"][data-column-id="${colId}"]`)!;

    try {
      app.mount(host);
      await vi.waitFor(() => {
        expect(host.querySelectorAll('.base-grid__row[data-row-id]')).toHaveLength(1);
      });

      // 1. 先聚焦配图格，再点本地文件格里会开浮层的文件名触发器：选区与 DOM 焦点必须一起移到文件格，不能留两个绿框
      cell('c_img').dispatchEvent(new MouseEvent('mousedown', { button: 0, bubbles: true }));
      await nextTick();
      expect(cell('c_img').dataset.selected).toBe('true');
      expect(document.activeElement).toBe(cell('c_img'));

      const fileTrigger = cell('c_file_pending').querySelector<HTMLElement>(
        '[data-file-links-trigger="true"]'
      )!;
      expect(fileTrigger).not.toBeNull();
      fileTrigger.dispatchEvent(new MouseEvent('mousedown', { button: 0, bubbles: true }));
      await nextTick();
      expect(cell('c_img').dataset.selected).toBeUndefined();
      expect(cell('c_file_pending').dataset.selected).toBe('true');
      expect(document.activeElement).toBe(cell('c_file_pending'));
      expect(document.body.querySelector('[data-floating-editor="true"]')).not.toBeNull();

      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await nextTick();

      // 2. 从待确认文件格点空图片格的“+ 选择图片”触发器：选区与 DOM 焦点同步移到空图片格
      const imgAddTrigger = cell('c_img_empty').querySelector<HTMLElement>(
        '[data-image-add-trigger="true"]'
      )!;
      expect(imgAddTrigger).not.toBeNull();
      imgAddTrigger.dispatchEvent(new MouseEvent('mousedown', { button: 0, bubbles: true }));
      await nextTick();
      expect(cell('c_file_pending').dataset.selected).toBeUndefined();
      expect(cell('c_img_empty').dataset.selected).toBe('true');
      expect(document.activeElement).toBe(cell('c_img_empty'));
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await nextTick();

      // 3. 点待确认按钮：先移选区到该文件格，再触发确认
      const confirmBtn = cell('c_file_pending').querySelector<HTMLElement>(
        '[data-file-link-confirm="true"]'
      )!;
      confirmBtn.dispatchEvent(new MouseEvent('mousedown', { button: 0, bubbles: true }));
      confirmBtn.click();
      await nextTick();
      expect(cell('c_file_pending').dataset.selected).toBe('true');
      expect(fileRuntime.confirm).toHaveBeenCalledTimes(1);

      // 4. 点可直接打开的文件按钮：先移选区到该文件格，再触发打开
      const openableBtn = cell('c_file_ready').querySelector<HTMLElement>(
        '[data-file-link-chip="true"]'
      )!;
      openableBtn.dispatchEvent(new MouseEvent('mousedown', { button: 0, bubbles: true }));
      openableBtn.click();
      await nextTick();
      expect(cell('c_file_ready').dataset.selected).toBe('true');
      expect(fileRuntime.open).toHaveBeenCalledTimes(1);

      // 5. 点图片缩略图预览按钮：先移选区到图片格，不误开浮层编辑器
      const previewBtn = cell('c_img').querySelector<HTMLElement>(
        '[data-image-preview-trigger="true"]'
      )!;
      previewBtn.dispatchEvent(new MouseEvent('mousedown', { button: 0, bubbles: true }));
      await nextTick();
      expect(cell('c_img').dataset.selected).toBe('true');
      expect(document.body.querySelector('[data-floating-editor="true"]')).toBeNull();

      // 看大图时按 Esc 只关大图，焦点仍在缩略图上，选中的格子不能跟着被清掉
      previewBtn.focus();
      previewBtn.click();
      await vi.waitFor(() => {
        expect(document.body.querySelector('.image-preview-modal')).not.toBeNull();
      });
      previewBtn.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
      );
      await vi.waitFor(() => {
        expect(document.body.querySelector('.image-preview-modal')).toBeNull();
      });
      expect(cell('c_img').dataset.selected).toBe('true');

      // 6. 点网址链接：先移选区到网址格，再打开外部链接
      const urlLink = cell('c_url').querySelector<HTMLAnchorElement>('[data-cell-link="true"]')!;
      urlLink.dispatchEvent(new MouseEvent('mousedown', { button: 0, bubbles: true }));
      urlLink.click();
      await nextTick();
      expect(cell('c_url').dataset.selected).toBe('true');
      expect(openExternalUrl).toHaveBeenCalledWith('https://example.invalid/station');

      // 7. 悬停并点 AI 列“重新生成”按钮：先移选区到 AI 格，再触发重新生成
      cell('c_ai').dispatchEvent(new MouseEvent('mousemove', { bubbles: true }));
      await vi.waitFor(() => {
        expect(cell('c_ai').querySelector('[data-generation-cell-regenerate="true"]')).not.toBeNull();
      });
      const regenBtn = cell('c_ai').querySelector<HTMLButtonElement>(
        '[data-generation-cell-regenerate="true"]'
      )!;
      regenBtn.dispatchEvent(new MouseEvent('mousedown', { button: 0, bubbles: true }));
      regenBtn.click();
      await nextTick();
      expect(cell('c_ai').dataset.selected).toBe('true');
      expect(submitGeneration).toHaveBeenCalledTimes(1);
    } finally {
      app.unmount();
      host.remove();
      for (const spy of spies) spy.mockRestore();
    }
  });
});

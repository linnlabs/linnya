// @vitest-environment jsdom
import '../../../shared/testkit/workspaceNotifications';
import type { JsonValue } from '@app/schemas';
import { SHARED_COMPONENT_LOCALIZATION_PORT_KEY } from '@linnya/renderer-ui/localization';
import type { BaseRowWindowSource, BaseWindowRow } from '@plugin/base/shared';
import { createApp, h, nextTick } from 'vue';
import { describe, expect, it, vi } from 'vitest';
import type { BaseGridColumn, BaseGridTableSource } from '../definitions/gridTypes';
import { clearTableUndoHistory } from '../orchestration/useTableUndoHistory';
import BaseGrid from './BaseGrid.vue';

async function flushUi(): Promise<void> {
  await nextTick();
  await new Promise(resolve => setTimeout(resolve, 25));
  await nextTick();
}

interface MutableRow {
  rowId: string;
  version: number;
  cells: Record<string, JsonValue>;
}

function createImageTestTable() {
  const rows: MutableRow[] = [
    {
      rowId: 'r0',
      version: 1,
      cells: {
        c0: '分镜 A',
        c_img: { kind: 'assets', assetIds: ['asset_1'], selectedAssetId: 'asset_1' },
      },
    },
    {
      rowId: 'r1',
      version: 1,
      cells: {
        c0: '分镜 B',
        c_img: null,
      },
    },
  ];
  const listeners = new Set<(change: { readonly containerId: string; readonly rowId: string; readonly version: number }) => void>();
  const uploadedFiles: Array<{ readonly rowId: string; readonly columnId: string; readonly names: readonly string[] }> = [];
  const assetUrls: Record<string, string> = {
    asset_1: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  };
  let uploadSeq = 0;

  const source: BaseRowWindowSource = {
    async readWindow(req) {
      const start = req.window.kind === 'range' ? req.window.start : 0;
      return {
        start,
        rows: rows.slice(start, start + req.window.limit).map(
          (r): BaseWindowRow => ({
            rowId: r.rowId,
            version: r.version,
            cells: { ...r.cells },
          })
        ),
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
    subscribe(_containerId, listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    async writeCell(req) {
      const row = rows.find(r => r.rowId === req.rowId);
      if (!row) return { ok: false, code: 'not_found', message: 'not found' };
      row.version += 1;
      row.cells[req.columnId] = req.value;
      for (const listener of listeners) {
        listener({ containerId: req.containerId, rowId: row.rowId, version: row.version });
      }
      return {
        ok: true,
        result: { rowId: row.rowId, columnId: req.columnId, version: row.version },
      };
    },
  };

  const columns: readonly BaseGridColumn[] = [
    { id: 'c0', label: '名称', type: 'text', width: 180 },
    { id: 'c_img', label: '参考图', type: 'image', width: 160 },
  ];

  const table: BaseGridTableSource = {
    source,
    containerId: 'tbl_img_ux',
    columnIds: columns.map(c => c.id),
    sorts: [],
    resolveAssetUrl: id => assetUrls[id] ?? null,
    uploadImageFiles: async ({ rowId, columnId, files }) => {
      uploadedFiles.push({ rowId, columnId, names: files.map(f => f.name) });
      const ids: string[] = [];
      for (const file of files) {
        uploadSeq += 1;
        const id = `asset_up_${uploadSeq}`;
        assetUrls[id] = `data:image/png;base64,uploaded_${file.name}`;
        ids.push(id);
      }
      return ids;
    },
  };

  return { rows, columns, table, uploadedFiles, assetUrls };
}

function makeImageFile(name: string): File {
  return new File([new Uint8Array([137, 80, 78, 71])], name, { type: 'image/png' });
}

function makeFakeDataTransfer(files: readonly File[]): DataTransfer {
  const fileList = Object.assign([...files], {
    item: (index: number) => files[index] ?? null,
  }) as unknown as FileList;
  const items = files.map(file => ({
    kind: 'file',
    type: file.type,
    getAsFile: () => file,
  })) as unknown as DataTransferItemList;
  return {
    files: fileList,
    items,
    types: ['Files'],
    dropEffect: 'none',
    getData: () => '',
  } as unknown as DataTransfer;
}

describe('BaseGrid 图片格大图预览与粘贴/拖入上传', () => {
  it('点击缩略图打开 ImagePreviewModal 看大图，且不误入单元格编辑态', async () => {
    const fixture = createImageTestTable();
    const host = document.createElement('div');
    host.style.width = '800px';
    host.style.height = '320px';
    document.body.appendChild(host);

    let handle: InstanceType<typeof BaseGrid> | null = null;
    const app = createApp({
      render: () =>
        h(BaseGrid, {
          ref: inst => {
            handle = inst as InstanceType<typeof BaseGrid> | null;
          },
          table: fixture.table,
          columns: fixture.columns,
        }),
    });
    app.provide(SHARED_COMPONENT_LOCALIZATION_PORT_KEY, {
      message: (_k, fallback) => fallback,
    });
    vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(320);
    vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(800);
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(800);
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(320);
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({
      width: 800,
      height: 320,
      top: 0,
      left: 0,
      right: 800,
      bottom: 320,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });

    try {
      app.mount(host);
      await flushUi();

      const thumbBtn = host.querySelector<HTMLButtonElement>(
        '[data-image-preview-trigger="true"][data-asset-id="asset_1"]'
      );
      expect(thumbBtn).not.toBeNull();
      thumbBtn!.click();
      // 弹窗先以不可见状态挂载，下一拍再打开，才会播放展开过渡。
      await flushUi();

      const modal = document.querySelector<HTMLElement>('.image-preview-modal');
      expect(modal).not.toBeNull();
      const previewImg = modal!.querySelector<HTMLImageElement>('img');
      expect(previewImg?.getAttribute('src')).toBe(fixture.assetUrls.asset_1);
      expect(handle!.getEditSession()).toBeNull();

      // 按 Escape 关闭预览
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      // 关闭时弹窗留在原处播完退出过渡再移除。
      await vi.waitFor(() => expect(document.querySelector('.image-preview-modal')).toBeNull());
    } finally {
      app.unmount();
      host.remove();
      clearTableUndoHistory(fixture.table.containerId);
      vi.restoreAllMocks();
    }
  });

  it('图片编辑浮层里打开的大图，按 Esc 或点背景只关大图，编辑浮层保留', async () => {
    const fixture = createImageTestTable();
    const host = document.createElement('div');
    document.body.appendChild(host);

    let handle: InstanceType<typeof BaseGrid> | null = null;
    const app = createApp({
      render: () =>
        h(BaseGrid, {
          ref: inst => {
            handle = inst as InstanceType<typeof BaseGrid> | null;
          },
          table: fixture.table,
          columns: fixture.columns,
        }),
    });
    app.provide(SHARED_COMPONENT_LOCALIZATION_PORT_KEY, {
      message: (_k, fallback) => fallback,
    });
    vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(320);
    vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(800);
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(800);
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(320);
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({
      width: 800,
      height: 320,
      top: 0,
      left: 0,
      right: 800,
      bottom: 320,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });
    const editorPreview = () =>
      [...document.querySelectorAll<HTMLElement>('[data-image-preview-trigger="true"]')].find(
        el => !el.closest('.base-grid__viewport')
      );
    const openPreview = async () => {
      editorPreview()!.click();
      await flushUi();
      const modal = document.querySelector<HTMLElement>('.image-preview-modal');
      expect(modal).not.toBeNull();
      return modal!;
    };
    const expectPreviewClosedEditorOpen = async () => {
      await vi.waitFor(() => expect(document.querySelector('.image-preview-modal')).toBeNull());
      expect(handle!.getEditSession()).not.toBeNull();
      expect(editorPreview()).toBeDefined();
    };

    try {
      app.mount(host);
      await flushUi();
      host
        .querySelector('[role="gridcell"][data-column-id="c_img"]')!
        .dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
      await flushUi();
      expect(handle!.getEditSession()).not.toBeNull();

      // 实机里大图打开后焦点仍在正在编辑的格子上：Esc 先经过表格的按键处理，再由浮层栈交给最上面的大图。
      await openPreview();
      host
        .querySelector('.base-grid__cell--popover-editing')!
        .dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await expectPreviewClosedEditorOpen();

      // 点大图背景：按下不能被编辑浮层当成点到了外面。
      const modal = await openPreview();
      modal.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
      modal.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await expectPreviewClosedEditorOpen();
    } finally {
      app.unmount();
      host.remove();
      clearTableUndoHistory(fixture.table.containerId);
      vi.restoreAllMocks();
    }
  });

  it('支持粘贴图片到活动图片格、以及拖拽图片文件到图片格（均走 uploadImageFiles 并写入单元格）', async () => {
    const fixture = createImageTestTable();
    const host = document.createElement('div');
    host.style.width = '800px';
    host.style.height = '320px';
    document.body.appendChild(host);

    const app = createApp({
      render: () =>
        h(BaseGrid, {
          table: fixture.table,
          columns: fixture.columns,
        }),
    });
    app.provide(SHARED_COMPONENT_LOCALIZATION_PORT_KEY, {
      message: (_k, fallback) => fallback,
    });
    vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(320);
    vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(800);
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(800);
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(320);
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({
      width: 800,
      height: 320,
      top: 0,
      left: 0,
      right: 800,
      bottom: 320,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });

    try {
      app.mount(host);
      await flushUi();

      const viewport = host.querySelector<HTMLElement>('.base-grid__viewport')!;
      const r1ImgCell = host.querySelector<HTMLElement>(
        '.base-grid__cell[data-row-index="1"][data-column-id="c_img"]'
      )!;
      expect(r1ImgCell).not.toBeNull();

      // 1. 选中 r1 的图片格并粘贴图片文件
      r1ImgCell.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
      await flushUi();

      const pasteEvent = new Event('paste', { bubbles: true, cancelable: true }) as ClipboardEvent;
      Object.defineProperty(pasteEvent, 'clipboardData', {
        value: makeFakeDataTransfer([makeImageFile('pasted.png')]),
      });
      viewport.dispatchEvent(pasteEvent);
      await flushUi();

      expect(fixture.uploadedFiles).toEqual([
        { rowId: 'r1', columnId: 'c_img', names: ['pasted.png'] },
      ]);
      expect(fixture.rows[1].cells.c_img).toEqual({
        kind: 'assets',
        assetIds: ['asset_up_1'],
        selectedAssetId: 'asset_up_1',
      } satisfies JsonValue);

      // 2. 拖入一张图片到 r0 的图片格 -> dragover 高亮，drop 追加第二张图
      const r0ImgCell = host.querySelector<HTMLElement>(
        '.base-grid__cell[data-row-index="0"][data-column-id="c_img"]'
      )!;
      const dragOverEvent = new Event('dragover', { bubbles: true, cancelable: true }) as DragEvent;
      Object.defineProperty(dragOverEvent, 'dataTransfer', {
        value: makeFakeDataTransfer([makeImageFile('dropped.png')]),
      });
      r0ImgCell.dispatchEvent(dragOverEvent);
      await nextTick();
      expect(r0ImgCell.getAttribute('data-image-drop-active')).toBe('true');

      const dropEvent = new Event('drop', { bubbles: true, cancelable: true }) as DragEvent;
      Object.defineProperty(dropEvent, 'dataTransfer', {
        value: makeFakeDataTransfer([makeImageFile('dropped.png')]),
      });
      r0ImgCell.dispatchEvent(dropEvent);
      await flushUi();

      expect(r0ImgCell.getAttribute('data-image-drop-active')).toBeNull();
      expect(fixture.uploadedFiles).toHaveLength(2);
      expect(fixture.uploadedFiles[1]).toEqual({
        rowId: 'r0',
        columnId: 'c_img',
        names: ['dropped.png'],
      });
      expect(fixture.rows[0].cells.c_img).toEqual({
        kind: 'assets',
        assetIds: ['asset_1', 'asset_up_2'],
        selectedAssetId: 'asset_1',
      } satisfies JsonValue);
    } finally {
      app.unmount();
      host.remove();
      clearTableUndoHistory(fixture.table.containerId);
      vi.restoreAllMocks();
    }
  });

  it('图片格编辑浮层在无图时只显示一句空态文案，单元格标为 popover-editing 避免重复「选择图片」', async () => {
    const fixture = createImageTestTable();
    const tableWithEmptyLibrary: BaseGridTableSource = {
      ...fixture.table,
      pickImageAssets: async () => [],
      listProjectImageAssets: async () => [],
    };
    const host = document.createElement('div');
    host.style.width = '800px';
    host.style.height = '320px';
    document.body.appendChild(host);

    const app = createApp({
      render: () =>
        h(BaseGrid, {
          table: tableWithEmptyLibrary,
          columns: fixture.columns,
        }),
    });
    app.provide(SHARED_COMPONENT_LOCALIZATION_PORT_KEY, {
      message: (_k, fallback) => fallback,
    });
    vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(320);
    vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(800);
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(800);
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(320);
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({
      width: 800,
      height: 320,
      top: 0,
      left: 0,
      right: 800,
      bottom: 320,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });

    try {
      app.mount(host);
      await flushUi();

      const r1ImgCell = host.querySelector<HTMLElement>(
        '.base-grid__cell[data-row-index="1"][data-column-id="c_img"]'
      )!;
      r1ImgCell.querySelector<HTMLElement>('[data-image-add-trigger="true"]')?.dispatchEvent(
        new MouseEvent('mousedown', { bubbles: true, button: 0 })
      );
      await flushUi();

      const popover = document.body.querySelector<HTMLElement>('[data-editor-type="image"]');
      expect(popover).not.toBeNull();
      // 浮层里仅保留一句空态文案，不重复出现“没有匹配的项目图片”
      expect(popover!.querySelectorAll('[data-popover-empty="true"]')).toHaveLength(1);
      expect(popover!.querySelector('[data-image-library="true"]')).toBeNull();
      // 打开浮层后单元格标记 popover-editing 以隐藏格内“+ 选择图片”触发器
      expect(r1ImgCell.getAttribute('data-popover-editing')).toBe('true');
    } finally {
      app.unmount();
      host.remove();
      clearTableUndoHistory(fixture.table.containerId);
      vi.restoreAllMocks();
    }
  });
});

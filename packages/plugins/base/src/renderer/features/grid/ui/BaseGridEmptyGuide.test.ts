// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, h, nextTick, ref } from 'vue';
import { createDevGridFixture } from '../../../dev/devGridAdapter';
import type { BaseGridColumn, BaseGridTableSource } from '../definitions/gridTypes';
import BaseGrid from './BaseGrid.vue';

const windowPaste = vi.hoisted(() => ({ triggerPaste: vi.fn() }));
vi.mock('@plugin/renderer/windowPaste', () => ({ triggerPaste: windowPaste.triggerPaste }));

function stubViewportGeometry(width = 720, height = 420) {
  const spies = [
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(width),
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(height),
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(width),
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(height),
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: HTMLElement
    ) {
      return {
        x: 0,
        y: 0,
        top: 0,
        left: 0,
        right: width,
        bottom: height,
        width,
        height,
        toJSON: () => ({}),
      };
    }),
  ];
  return () => {
    for (const spy of spies) spy.mockRestore();
  };
}

describe('BaseGrid 空表引导', () => {
  const cleanups: (() => void)[] = [];

  beforeEach(() => {
    windowPaste.triggerPaste.mockReset();
  });

  afterEach(() => {
    while (cleanups.length > 0) cleanups.pop()?.();
  });

  it('0 行空表在表头下方显示新建记录、从剪贴板粘贴表格、导入 CSV 三个引导操作，不遮挡表头', async () => {
    cleanups.push(stubViewportGeometry());

    const fixture = createDevGridFixture({ rows: 0, columns: 2, delayMs: 0 });
    const columns: readonly BaseGridColumn[] = [
      { id: 'c0', label: '名称', type: 'text', width: 200 },
      { id: 'c1', label: '金额', type: 'number', width: 140 },
    ];
    const tableRef = ref<BaseGridTableSource>({
      source: fixture.source,
      containerId: fixture.containerId,
      columnIds: columns.map(c => c.id),
      sorts: [],
    });

    const importCsvClicks: number[] = [];
    const gridRef = ref<InstanceType<typeof BaseGrid> | null>(null);
    const host = document.createElement('div');
    document.body.appendChild(host);
    cleanups.push(() => host.remove());

    const app = createApp({
      render: () =>
        h(BaseGrid, {
          ref: gridRef,
          table: tableRef.value,
          columns,
          showImportCsv: true,
          onImportCsv: () => importCsvClicks.push(1),
        }),
    });
    app.mount(host);
    cleanups.push(() => app.unmount());

    await vi.waitFor(() => {
      expect(host.querySelector('[data-grid-empty-guide="empty"]')).not.toBeNull();
    });

    // 表头位于空表引导之前，不被遮挡
    const header = host.querySelector('.base-grid__header')!;
    const guide = host.querySelector('[data-grid-empty-guide="empty"]')!;
    expect(header).not.toBeNull();
    expect(header.compareDocumentPosition(guide) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    expect(host.querySelector('[data-empty-guide-action="add-row"]')).not.toBeNull();
    expect(host.querySelector('[data-empty-guide-action="paste-table"]')).not.toBeNull();
    expect(host.querySelector('[data-empty-guide-action="import-csv"]')).not.toBeNull();

    // 1. 点击导入 CSV 触发事件
    host.querySelector<HTMLButtonElement>('[data-empty-guide-action="import-csv"]')!.click();
    await nextTick();
    expect(importCsvClicks).toHaveLength(1);

    // 2. 筛选条件导致 0 行时切换为筛选空态而非空表导入引导
    tableRef.value = {
      ...tableRef.value,
      filter: {
        kind: 'all',
        terms: [{ kind: 'equals', fieldId: 'c0', value: '不存在' }],
      },
    };
    await vi.waitFor(() => {
      expect(host.querySelector('[data-grid-empty-guide="filtered"]')).not.toBeNull();
    });
    expect(host.querySelector('[data-empty-guide-action="import-csv"]')).toBeNull();

    // 清除筛选回到空表引导
    tableRef.value = { ...tableRef.value, filter: undefined };
    await vi.waitFor(() => {
      expect(host.querySelector('[data-grid-empty-guide="empty"]')).not.toBeNull();
    });

    // 3. 从剪贴板粘贴表格到 0 行表 -> 焦点回到表格后触发一次宿主粘贴，沿用既有粘贴处理并弹出追加确认
    const pastedText = '第一条\t100\n第二条\t200';
    windowPaste.triggerPaste.mockImplementation(async () => {
      const viewport = host.querySelector('.base-grid__viewport');
      expect(document.activeElement).toBe(viewport);
      const pasteEvent = new Event('paste', { bubbles: true, cancelable: true }) as ClipboardEvent;
      Object.defineProperty(pasteEvent, 'clipboardData', {
        value: {
          getData: (type: string) => type === 'text/plain' ? pastedText : '',
        },
      });
      // 真实窗口里回执可能先于 paste 事件到达，此时不能误报“剪贴板没有内容”。
      setTimeout(() => viewport?.dispatchEvent(pasteEvent));
      return { ok: true as const };
    });
    host.querySelector<HTMLButtonElement>('[data-empty-guide-action="paste-table"]')!.click();
    await vi.waitFor(() => {
      expect(gridRef.value!.getPendingPasteAppend()?.missingRowCount).toBe(2);
    });
    expect(windowPaste.triggerPaste).toHaveBeenCalledOnce();
    expect(host.querySelector('[data-empty-guide-hint="true"]')).toBeNull();
    const confirmed = await gridRef.value!.confirmPasteAppend();
    expect(confirmed).toBe(true);
    await vi.waitFor(() => {
      expect(host.querySelector('[data-grid-empty-guide]')).toBeNull();
      expect(host.querySelector('[data-grid-record-count="true"]')?.getAttribute('data-record-count')).toBe('2');
    });
  });

  it('空表粘贴触发失败时保留快捷键提示，焦点仍在表格', async () => {
    cleanups.push(stubViewportGeometry());

    const fixture = createDevGridFixture({ rows: 0, columns: 2, delayMs: 0 });
    const columns: readonly BaseGridColumn[] = [
      { id: 'c0', label: '名称', type: 'text', width: 200 },
      { id: 'c1', label: '金额', type: 'number', width: 140 },
    ];
    const table: BaseGridTableSource = {
      source: fixture.source,
      containerId: fixture.containerId,
      columnIds: columns.map(c => c.id),
      sorts: [],
    };

    const host = document.createElement('div');
    document.body.appendChild(host);
    cleanups.push(() => host.remove());
    const app = createApp({ render: () => h(BaseGrid, { table, columns }) });
    app.mount(host);
    cleanups.push(() => app.unmount());

    await vi.waitFor(() => {
      expect(host.querySelector('[data-grid-empty-guide="empty"]')).not.toBeNull();
    });
    windowPaste.triggerPaste.mockResolvedValueOnce({ ok: false, reason: 'window_not_focused' });
    host.querySelector<HTMLButtonElement>('[data-empty-guide-action="paste-table"]')!.click();
    await vi.waitFor(() => {
      expect(host.querySelector('[data-empty-guide-hint="true"]')?.textContent).toContain(
        '可复制表格内容后粘贴'
      );
    });
    expect(document.activeElement).toBe(host.querySelector('.base-grid__viewport'));
  });

  it('空表粘贴时剪贴板没有可粘贴文本才显示快捷键提示', async () => {
    cleanups.push(stubViewportGeometry());

    const fixture = createDevGridFixture({ rows: 0, columns: 2, delayMs: 0 });
    const columns: readonly BaseGridColumn[] = [
      { id: 'c0', label: '名称', type: 'text', width: 200 },
      { id: 'c1', label: '金额', type: 'number', width: 140 },
    ];
    const table: BaseGridTableSource = {
      source: fixture.source,
      containerId: fixture.containerId,
      columnIds: columns.map(c => c.id),
      sorts: [],
    };

    const host = document.createElement('div');
    document.body.appendChild(host);
    cleanups.push(() => host.remove());
    const app = createApp({ render: () => h(BaseGrid, { table, columns }) });
    app.mount(host);
    cleanups.push(() => app.unmount());

    await vi.waitFor(() => {
      expect(host.querySelector('[data-grid-empty-guide="empty"]')).not.toBeNull();
    });
    windowPaste.triggerPaste.mockImplementation(async () => {
      const viewport = host.querySelector('.base-grid__viewport');
      const pasteEvent = new Event('paste', { bubbles: true, cancelable: true }) as ClipboardEvent;
      Object.defineProperty(pasteEvent, 'clipboardData', {
        value: { getData: () => '' },
      });
      viewport?.dispatchEvent(pasteEvent);
      return { ok: true as const };
    });
    host.querySelector<HTMLButtonElement>('[data-empty-guide-action="paste-table"]')!.click();
    await vi.waitFor(() => {
      expect(host.querySelector('[data-empty-guide-hint="true"]')?.textContent).toContain(
        '可复制表格内容后粘贴'
      );
    });
    expect(windowPaste.triggerPaste).toHaveBeenCalledOnce();
  });

  it('点击空表引导「新建记录」可直接新建首行并退出空态', async () => {
    cleanups.push(stubViewportGeometry());

    const fixture = createDevGridFixture({ rows: 0, columns: 2, delayMs: 0 });
    const columns: readonly BaseGridColumn[] = [
      { id: 'c0', label: '名称', type: 'text', width: 200 },
      { id: 'c1', label: '金额', type: 'number', width: 140 },
    ];
    const table: BaseGridTableSource = {
      source: fixture.source,
      containerId: fixture.containerId,
      columnIds: columns.map(c => c.id),
      sorts: [],
    };

    const host = document.createElement('div');
    document.body.appendChild(host);
    cleanups.push(() => host.remove());

    const app = createApp({
      render: () => h(BaseGrid, { table, columns }),
    });
    app.mount(host);
    cleanups.push(() => app.unmount());

    await vi.waitFor(() => {
      expect(host.querySelector('[data-grid-empty-guide="empty"]')).not.toBeNull();
    });

    host.querySelector<HTMLButtonElement>('[data-empty-guide-action="add-row"]')!.click();
    await vi.waitFor(() => {
      expect(host.querySelector('[data-grid-empty-guide]')).toBeNull();
      expect(host.querySelector('[data-grid-record-count="true"]')?.getAttribute('data-record-count')).toBe('1');
    });
  });

  it('筛选空态提供「清除筛选」按钮，支持鼠标点击与键盘聚焦触发清除并恢复记录', async () => {
    cleanups.push(stubViewportGeometry());

    const fixture = createDevGridFixture({ rows: 3, columns: 2, delayMs: 0 });
    const columns: readonly BaseGridColumn[] = [
      { id: 'c0', label: '名称', type: 'text', width: 200 },
      { id: 'c1', label: '金额', type: 'number', width: 140 },
    ];
    const tableRef = ref<BaseGridTableSource>({
      source: fixture.source,
      containerId: fixture.containerId,
      columnIds: columns.map(c => c.id),
      sorts: [],
      filter: {
        kind: 'all',
        terms: [{ kind: 'equals', fieldId: 'c0', value: '不存在的记录' }],
      },
    });
    let clearCount = 0;

    const host = document.createElement('div');
    document.body.appendChild(host);
    cleanups.push(() => host.remove());

    const app = createApp({
      render: () =>
        h(BaseGrid, {
          table: tableRef.value,
          columns,
          onClearFilter: () => {
            clearCount += 1;
            tableRef.value = { ...tableRef.value, filter: undefined };
          },
        }),
    });
    app.mount(host);
    cleanups.push(() => app.unmount());

    await vi.waitFor(() => {
      expect(host.querySelector('[data-grid-empty-guide="filtered"]')).not.toBeNull();
    });

    // 1. 鼠标点击「清除筛选」恢复 3 条记录
    const clearBtn = host.querySelector<HTMLButtonElement>('[data-empty-clear-filter="true"]')!;
    expect(clearBtn).not.toBeNull();
    expect(clearBtn.textContent?.trim()).toBe('清除筛选');
    clearBtn.click();
    await vi.waitFor(() => {
      expect(clearCount).toBe(1);
      expect(host.querySelector('[data-grid-empty-guide]')).toBeNull();
      expect(
        host.querySelector('[data-grid-record-count="true"]')?.getAttribute('data-record-count')
      ).toBe('3');
    });

    // 2. 再次进入筛选空态，通过键盘聚焦按钮触发清除
    tableRef.value = {
      ...tableRef.value,
      filter: {
        kind: 'all',
        terms: [{ kind: 'equals', fieldId: 'c0', value: '仍不存在' }],
      },
    };
    await vi.waitFor(() => {
      expect(host.querySelector('[data-grid-empty-guide="filtered"]')).not.toBeNull();
    });
    const clearBtn2 = host.querySelector<HTMLButtonElement>('[data-empty-clear-filter="true"]')!;
    clearBtn2.focus();
    expect(document.activeElement).toBe(clearBtn2);
    expect(clearBtn2.tagName).toBe('BUTTON');
    expect(clearBtn2.disabled).toBe(false);
    clearBtn2.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    clearBtn2.click();
    await vi.waitFor(() => {
      expect(clearCount).toBe(2);
      expect(host.querySelector('[data-grid-empty-guide]')).toBeNull();
    });
  });

  it('0 列空态统一为说明文案加「新建列」按钮，支持点击与键盘聚焦，只读态隐藏按钮', async () => {
    cleanups.push(stubViewportGeometry());

    const fixture = createDevGridFixture({ rows: 0, columns: 0, delayMs: 0 });
    const showAddColumnRef = ref(true);
    const addRequests: (HTMLElement | null)[] = [];

    const table: BaseGridTableSource = {
      source: fixture.source,
      containerId: fixture.containerId,
      columnIds: [],
      sorts: [],
    };

    const host = document.createElement('div');
    document.body.appendChild(host);
    cleanups.push(() => host.remove());

    const app = createApp({
      render: () =>
        h(BaseGrid, {
          table,
          columns: [],
          showAddColumn: showAddColumnRef.value,
          onAddColumn: req => addRequests.push(req?.anchorEl ?? null),
        }),
    });
    app.mount(host);
    cleanups.push(() => app.unmount());

    await vi.waitFor(() => {
      expect(host.querySelector('[data-no-columns-empty="true"]')).not.toBeNull();
    });

    const addBtn = host.querySelector<HTMLButtonElement>('[data-empty-add-column="true"]')!;
    expect(addBtn).not.toBeNull();
    expect(addBtn.textContent?.trim()).toBe('新建列');
    expect(host.querySelector('[data-no-columns-empty="true"]')?.textContent).toContain('本表尚无列。');

    // 鼠标点击传入按钮自身作为定位锚点
    addBtn.click();
    await nextTick();
    expect(addRequests).toHaveLength(1);
    expect(addRequests[0]).toBe(addBtn);

    // 键盘聚焦按钮并触发
    addBtn.focus();
    expect(document.activeElement).toBe(addBtn);
    addBtn.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
    addBtn.click();
    await nextTick();
    expect(addRequests).toHaveLength(2);

    // 只读态隐藏「新建列」按钮，只保留说明文案
    showAddColumnRef.value = false;
    await nextTick();
    expect(host.querySelector('[data-empty-add-column="true"]')).toBeNull();
    expect(host.querySelector('[data-no-columns-empty="true"]')?.textContent).toContain('本表尚无列。');
  });
});

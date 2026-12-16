// @vitest-environment jsdom
import { showNotice, hideNotice, lastNoticeAction } from '../../../shared/testkit/workspaceNotifications';
import { SHARED_COMPONENT_LOCALIZATION_PORT_KEY } from '@linnya/renderer-ui/localization';
import { createApp, h, nextTick } from 'vue';
import { describe, expect, it, vi } from 'vitest';
import { createDevGridFixture } from '../../../dev/devGridAdapter';
import type { BaseGridColumn, BaseGridTableSource } from '../definitions/gridTypes';
import BaseGrid from './BaseGrid.vue';

async function flushUi(): Promise<void> {
  await nextTick();
  await new Promise(resolve => setTimeout(resolve, 25));
  await nextTick();
}

describe('BaseGrid 错误通知、单元格标注与提示气泡', () => {
  const columns: readonly BaseGridColumn[] = [
    { id: 'c0', label: '名称', type: 'text', width: 200 },
    { id: 'c1', label: '金额', type: 'number', width: 120 },
  ];

  it('排序或标题列限制通过宿主说明，行首手柄的不可拖动原因仍留在菜单', async () => {
    const adapter = createDevGridFixture({ rows: 3, columns: 2, delayMs: 0 });
    const table: BaseGridTableSource = {
      source: adapter.source,
      containerId: adapter.containerId,
      columnIds: adapter.columnIds,
      sorts: [{ columnId: 'c1', direction: 'asc' }],
    };

    const host = document.createElement('div');
    host.style.width = '800px';
    host.style.height = '360px';
    document.body.appendChild(host);

    let gridHandle: InstanceType<typeof BaseGrid> | null = null;
    const app = createApp({
      render: () =>
        h(BaseGrid, {
          ref: inst => {
            gridHandle = inst as InstanceType<typeof BaseGrid> | null;
          },
          table,
          columns,
        }),
    });
    app.provide(SHARED_COMPONENT_LOCALIZATION_PORT_KEY, {
      message: (_k, fallback) => fallback,
    });
    vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(360);
    vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(800);

    try {
      app.mount(host);
      await flushUi();

      // 1. 行首手柄与编辑器块手柄一致：没有悬停提示（共享提示与原生 title 都没有），只保留无障碍名称
      const handleBtn = host.querySelector<HTMLButtonElement>('[data-row-action="handle"]')!;
      expect(handleBtn).not.toBeNull();
      expect(handleBtn.getAttribute('title')).toBeNull();
      expect(handleBtn.getAttribute('data-linnya-tooltip')).toBeNull();
      expect(handleBtn.getAttribute('aria-label')).toBe('可拖动记录调整顺序，也可点击打开操作菜单。');

      // 排序视图下点手柄：菜单末尾给出禁用的“拖动调整顺序”，说明里写清为什么不能拖
      handleBtn.click();
      await flushUi();
      const reorderItem = document.body.querySelector<HTMLElement>(
        '[data-row-menu-panel="true"] .base-grid__menu-opt--row-reorder'
      );
      expect(reorderItem).not.toBeNull();
      expect(reorderItem!.getAttribute('aria-disabled')).toBe('true');
      expect(reorderItem!.textContent).toContain('拖动调整顺序');
      expect(reorderItem!.textContent).toContain('当前视图已应用排序。请清除排序后再拖动记录。');
      reorderItem!.click();
      await flushUi();
      // 禁用项点了不触发任何动作，菜单仍开着；Esc 关掉后再继续
      expect(document.body.querySelector('[data-row-menu-panel="true"]')).not.toBeNull();
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await flushUi();
      expect(handleBtn.getAttribute('aria-expanded')).toBe('false');

      expect(showNotice).not.toHaveBeenCalled();
      expect(await gridHandle!.reorderRowsByIndices(0, 1, 'after')).toBe(false);
      await flushUi();
      expect(showNotice).toHaveBeenLastCalledWith(expect.stringContaining('排序'), 'info');
      expect(await gridHandle!.hideColumn('c0')).toBe(false);
      await flushUi();
      expect(showNotice).toHaveBeenLastCalledWith(expect.stringContaining('标题列'), 'info');
    } finally {
      app.unmount();
      host.remove();
      vi.restoreAllMocks();
    }
  });

  it('粘贴失败保留问题格和辅助说明，宿主可清除标注，重试成功撤回同一报错', async () => {
    const adapter = createDevGridFixture({ rows: 3, columns: 2, delayMs: 0 });
    const table: BaseGridTableSource = {
      source: adapter.source,
      containerId: adapter.containerId,
      columnIds: adapter.columnIds,
      sorts: [],
    };

    const host = document.createElement('div');
    host.style.width = '800px';
    host.style.height = '360px';
    document.body.appendChild(host);

    let gridHandle: InstanceType<typeof BaseGrid> | null = null;
    const app = createApp({
      render: () =>
        h(BaseGrid, {
          ref: inst => {
            gridHandle = inst as InstanceType<typeof BaseGrid> | null;
          },
          table,
          columns,
        }),
    });
    app.provide(SHARED_COMPONENT_LOCALIZATION_PORT_KEY, {
      message: (_k, fallback) => fallback,
    });
    vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(360);
    vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(800);
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(800);
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(360);
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({
      x: 0,
      y: 0,
      top: 0,
      left: 0,
      right: 800,
      bottom: 360,
      width: 800,
      height: 360,
      toJSON: () => ({}),
    });

    try {
      app.mount(host);
      await flushUi();

      // 粘贴非法数字后，读屏说明和宿主通知应能定位到同一个问题格。
      const numCell = host.querySelector<HTMLElement>(
        '.base-grid__cell[data-row-index="0"][data-column-id="c1"]'
      )!;
      expect(numCell).not.toBeNull();
      numCell.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
      await flushUi();

      await gridHandle!.pasteClipboardData({ text: '不是数字' });
      await flushUi();

      // 问题单元格标红 + aria-invalid + aria-describedby，不放原生 title 提示气泡
      expect(numCell.getAttribute('data-issue')).toBe('true');
      expect(numCell.getAttribute('aria-invalid')).toBe('true');
      expect(numCell.getAttribute('title')).toBeNull();
      const describedBy = numCell.getAttribute('aria-describedby');
      expect(describedBy).toBeTruthy();
      expect(document.getElementById(describedBy!)?.textContent?.trim()).toBeTruthy();

      const failure = showNotice.mock.lastCall;
      expect(failure?.[1]).toBe('error');
      expect(failure?.[0]).toContain(document.getElementById(describedBy!)?.textContent?.trim());
      const key = failure?.[2]?.recoveryKey;
      expect(key).toBeTruthy();
      const clear = lastNoticeAction();
      expect(clear.label).toBe('清除标注');
      await clear.onClick();
      await flushUi();
      expect(numCell.getAttribute('data-issue')).toBeNull();
      expect(hideNotice).toHaveBeenCalledWith(key);

      await gridHandle!.pasteClipboardData({ text: '还是不是数字' });
      await flushUi();
      expect(showNotice.mock.lastCall?.[2]?.recoveryKey).toBe(key);
      await clear.onClick();
      expect(numCell.getAttribute('data-issue')).toBe('true');
      hideNotice.mockClear();
      await gridHandle!.pasteClipboardData({ text: '127' });
      await flushUi();
      expect(numCell.getAttribute('data-issue')).toBeNull();
      expect(hideNotice).toHaveBeenCalledWith(key);
    } finally {
      app.unmount();
      host.remove();
      vi.restoreAllMocks();
    }
  });
});

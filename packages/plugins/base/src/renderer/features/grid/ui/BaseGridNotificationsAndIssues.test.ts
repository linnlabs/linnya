// @vitest-environment jsdom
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

describe('BaseGrid 错误提示条、单元格标注与提示气泡', () => {
  const columns: readonly BaseGridColumn[] = [
    { id: 'c0', label: '名称', type: 'text', width: 200 },
    { id: 'c1', label: '金额', type: 'number', width: 120 },
  ];

  it('非错误防护提示走中性 NotificationBar，支持鼠标与键盘关闭；行首手柄不弹提示，不能拖动的原因写在手柄菜单里', async () => {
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

      // 2. 尝试在排序视图里拖动行序 -> 中性 info 通知条（不是红色错误），且不用裸 <p role="alert">
      const moved = await gridHandle!.reorderRowsByIndices(0, 1, 'after');
      expect(moved).toBe(false);
      await flushUi();

      const noticeLayer = host.querySelector<HTMLElement>('.base-grid__floating-notice-layer')!;
      expect(noticeLayer.getAttribute('data-grid-status-error')).toBeNull();
      expect(noticeLayer.querySelector('.notification-bar.notification-type-info[role="status"]')).not.toBeNull();
      expect(noticeLayer.querySelector('.notification-type-error')).toBeNull();

      // 鼠标点击关闭按钮
      const dismissBtn = noticeLayer.querySelector<HTMLButtonElement>(
        '[data-grid-notice-dismiss="true"]'
      )!;
      expect(dismissBtn).not.toBeNull();
      dismissBtn.click();
      await flushUi();
      expect(
        noticeLayer.querySelector('.notification-bar:not(.notification-fade-leave-active)')
      ).toBeNull();

      // 3. 尝试隐藏标题列 -> 同样走中性提示条，并用键盘聚焦关闭
      const hidden = await gridHandle!.hideColumn('c0');
      expect(hidden).toBe(false);
      await flushUi();

      expect(noticeLayer.getAttribute('data-grid-status-error')).toBeNull();
      expect(noticeLayer.querySelector('.notification-bar.notification-type-info[role="status"]')).not.toBeNull();
      const dismissBtn2 = noticeLayer.querySelector<HTMLButtonElement>(
        '[data-grid-notice-dismiss="true"]'
      )!;
      dismissBtn2.focus();
      expect(document.activeElement).toBe(dismissBtn2);
      dismissBtn2.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      dismissBtn2.click();
      await flushUi();
      expect(
        noticeLayer.querySelector('.notification-bar:not(.notification-fade-leave-active)')
      ).toBeNull();
    } finally {
      app.unmount();
      host.remove();
      vi.restoreAllMocks();
    }
  });

  it('真实写入失败走红色错误通知条，问题单元格不放 title 而是通过 aria-invalid 与活动格通知条展示，支持鼠标与键盘清除', async () => {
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

      // 选中数字列第 0 行，粘贴非法数字触发问题单元格与红色错误通知条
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

      // 红色错误通知条展示在容器浮层内，包含该单元格的错误说明
      const noticeLayer = host.querySelector<HTMLElement>('.base-grid__floating-notice-layer')!;
      expect(noticeLayer.getAttribute('data-grid-status-error')).toBe('true');
      expect(noticeLayer.querySelector('.notification-bar.notification-type-error[role="alert"]')).not.toBeNull();

      // 键盘聚焦「清除标注」并触发清除
      const clearActionBtn = noticeLayer.querySelector<HTMLButtonElement>(
        '[data-grid-notice-action="action"]'
      )!;
      expect(clearActionBtn).not.toBeNull();
      clearActionBtn.focus();
      expect(document.activeElement).toBe(clearActionBtn);
      clearActionBtn.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      clearActionBtn.click();
      await flushUi();

      expect(numCell.getAttribute('data-issue')).toBeNull();
      expect(
        noticeLayer.querySelector('.notification-bar:not(.notification-fade-leave-active)')
      ).toBeNull();

      // 再触发一次并用鼠标点击「清除标注」
      await gridHandle!.pasteClipboardData({ text: '还是不是数字' });
      await flushUi();
      expect(
        noticeLayer.querySelector('.notification-bar.notification-type-error[role="alert"]')
      ).not.toBeNull();
      noticeLayer.querySelector<HTMLButtonElement>('[data-grid-notice-action="action"]')!.click();
      await flushUi();
      expect(
        noticeLayer.querySelector('.notification-bar:not(.notification-fade-leave-active)')
      ).toBeNull();
    } finally {
      app.unmount();
      host.remove();
      vi.restoreAllMocks();
    }
  });
});

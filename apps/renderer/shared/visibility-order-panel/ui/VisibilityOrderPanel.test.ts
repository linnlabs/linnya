// @vitest-environment jsdom
import { createApp, defineComponent, h, nextTick, reactive } from 'vue';
import { describe, expect, it, vi } from 'vitest';
import VisibilityOrderPanel from './VisibilityOrderPanel.vue';
import type { VisibilityOrderPanelItem } from '../definitions/visibilityOrderPanel';

const MockIcon = defineComponent({
  name: 'MockIcon',
  render: () => h('svg', { 'data-mock-icon': 'true' }),
});

function mountPanel(options: {
  items: VisibilityOrderPanelItem[];
  resetDisabled?: boolean;
}) {
  const onToggle = vi.fn();
  const onMove = vi.fn();
  const onReset = vi.fn();
  const state = reactive({
    items: options.items,
    resetDisabled: options.resetDisabled ?? false,
  });
  const root = document.createElement('div');
  document.body.append(root);
  const app = createApp({
    render: () => h(VisibilityOrderPanel, {
      items: state.items,
      heading: '显示条目',
      resetLabel: '恢复默认',
      resetDisabled: state.resetDisabled,
      onToggle,
      onMove,
      onReset,
    }),
  });
  app.mount(root);
  return {
    root,
    state,
    onToggle,
    onMove,
    onReset,
    unmount() {
      app.unmount();
      root.remove();
    },
  };
}

describe('VisibilityOrderPanel', () => {
  it('按显隐分组渲染并支持可选图标、点击切换与禁用恢复默认', async () => {
    const view = mountPanel({
      items: [
        { id: 'a', label: '第一项', icon: MockIcon, visible: true },
        { id: 'b', label: '第二项', visible: false },
        { id: 'c', label: '第三项', icon: MockIcon, visible: true },
      ],
      resetDisabled: true,
    });
    try {
      const items = [...view.root.querySelectorAll<HTMLButtonElement>('.visibility-order-panel__item')];
      expect(items.map(el => el.textContent?.trim())).toEqual(['第一项', '第三项', '第二项']);
      expect(items[0]?.getAttribute('aria-pressed')).toBe('true');
      expect(items[2]?.getAttribute('aria-pressed')).toBe('false');
      expect(items[2]?.classList.contains('is-hidden')).toBe(true);
      expect(items[0]?.querySelector('[data-mock-icon="true"]')).not.toBeNull();
      expect(items[2]?.querySelector('[data-mock-icon="true"]')).toBeNull();

      items[0]?.click();
      items[2]?.click();
      expect(view.onToggle).toHaveBeenNthCalledWith(1, 'a');
      expect(view.onToggle).toHaveBeenNthCalledWith(2, 'b');

      const resetButton = view.root.querySelector<HTMLButtonElement>('.visibility-order-panel__reset');
      expect(resetButton?.disabled).toBe(true);
      resetButton?.click();
      expect(view.onReset).not.toHaveBeenCalled();

      view.state.resetDisabled = false;
      await nextTick();
      expect(resetButton?.disabled).toBe(false);
      resetButton?.click();
      expect(view.onReset).toHaveBeenCalledOnce();
    } finally {
      view.unmount();
    }
  });

  it('拖动时按方向标出上方或下方落点线，松手发出 move，且支持 Alt+↑/↓', async () => {
    const view = mountPanel({
      items: [
        { id: 'a', label: 'A', visible: true },
        { id: 'b', label: 'B', visible: true },
        { id: 'c', label: 'C', visible: true },
      ],
    });
    try {
      const buttons = () => [...view.root.querySelectorAll<HTMLButtonElement>('.visibility-order-panel__item')];

      // 从上往下拖（a -> c）：目标行标在下方
      buttons()[0]?.dispatchEvent(new Event('dragstart', { bubbles: true }));
      buttons()[2]?.dispatchEvent(new Event('dragover', { bubbles: true, cancelable: true }));
      await nextTick();
      expect(buttons()[0]?.classList.contains('is-dragging')).toBe(true);
      expect(buttons()[2]?.classList.contains('is-drop-after')).toBe(true);
      expect(buttons()[2]?.classList.contains('is-drop-before')).toBe(false);

      buttons()[2]?.dispatchEvent(new Event('drop', { bubbles: true, cancelable: true }));
      await nextTick();
      expect(view.onMove).toHaveBeenCalledWith('a', 'c');
      expect(buttons()[0]?.classList.contains('is-dragging')).toBe(false);

      // 从下往上拖（c -> a）：目标行标在上方
      buttons()[2]?.dispatchEvent(new Event('dragstart', { bubbles: true }));
      buttons()[0]?.dispatchEvent(new Event('dragover', { bubbles: true, cancelable: true }));
      await nextTick();
      expect(buttons()[0]?.classList.contains('is-drop-before')).toBe(true);
      expect(buttons()[0]?.classList.contains('is-drop-after')).toBe(false);
      buttons()[2]?.dispatchEvent(new Event('dragend', { bubbles: true }));

      // 键盘 Alt+↑ / Alt+↓
      buttons()[1]?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', altKey: true, bubbles: true, cancelable: true }));
      buttons()[1]?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', altKey: true, bubbles: true, cancelable: true }));
      expect(view.onMove).toHaveBeenNthCalledWith(2, 'b', 'a');
      expect(view.onMove).toHaveBeenNthCalledWith(3, 'b', 'c');
    } finally {
      view.unmount();
    }
  });
});

// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp, h, nextTick, reactive, type App } from 'vue';
import { NotificationBar, type NotificationType } from '@linnya/renderer-ui';

interface MountedNotificationBar {
  readonly app: App;
  readonly host: HTMLDivElement;
  readonly state: {
    message: string;
    right: number;
    type: NotificationType;
    visible: boolean;
  };
}

const mountedBars: MountedNotificationBar[] = [];

function mountNotificationBar(options: Partial<MountedNotificationBar['state']> = {}): MountedNotificationBar {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const state = reactive({
    message: '通知内容',
    right: 20,
    type: 'info' as NotificationType,
    visible: true,
    ...options,
  });
  const app = createApp({
    render: () => h(NotificationBar, state),
  });
  app.mount(host);
  const mounted = { app, host, state };
  mountedBars.push(mounted);
  return mounted;
}

afterEach(() => {
  while (mountedBars.length > 0) {
    const mounted = mountedBars.pop();
    mounted?.app.unmount();
    mounted?.host.remove();
  }
});

describe('NotificationBar', () => {
  it.each([
    ['success', 'status', 'polite', false],
    ['info', 'status', 'polite', false],
    ['warning', 'status', 'polite', true],
    ['error', 'alert', 'assertive', true],
  ] as const)('%s 向读屏器声明通知优先级，只有提醒和报错可关闭', (type, role, live, closable) => {
    const { host } = mountNotificationBar({ type });
    const bar = host.querySelector(`[role="${role}"]`);
    expect(bar?.getAttribute('aria-live')).toBe(live);
    expect(bar?.textContent).toContain('通知内容');
    expect(Boolean(bar?.querySelector('button[aria-label]'))).toBe(closable);
  });

  it('操作与关闭分别通知调用方', () => {
    const onAction = vi.fn();
    const onClose = vi.fn();
    const host = document.createElement('div');
    const app = createApp(NotificationBar, {
      visible: true, message: '未保存', type: 'error', actionLabel: '重试', onAction, onClose,
    });
    app.mount(host);
    try {
      const buttons = host.querySelectorAll('button');
      expect(buttons[0]?.textContent).toBe('重试');
      buttons[0]?.click();
      expect(onAction).toHaveBeenCalledOnce();
      expect(onClose).not.toHaveBeenCalled();
      buttons[1]?.click();
      expect(onClose).toHaveBeenCalledOnce();
      expect(onAction).toHaveBeenCalledOnce();
    } finally {
      app.unmount();
    }
  });

  it('由显式 props 控制显示和 Host 计算后的右侧位置', async () => {
    const { host, state } = mountNotificationBar({ right: 96, visible: false });
    await nextTick();
    expect(host.querySelector('.notification-bar')).toBeNull();

    state.visible = true;
    await nextTick();
    expect(host.querySelector<HTMLElement>('.notification-bar')?.style.right).toBe('96px');
  });

  it('支持 container 定位与 actions 操作插槽', async () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const app = createApp({
      render: () =>
        h(
          NotificationBar,
          { visible: true, message: '已删除列“备注”', type: 'info', position: 'container', right: 16 },
          { actions: () => h('button', { type: 'button', 'data-test-undo': 'true' }, '撤回') }
        ),
    });
    app.mount(host);
    mountedBars.push({
      app,
      host,
      state: reactive({ message: '', right: 16, type: 'info' as NotificationType, visible: true }),
    });
    await nextTick();

    const bar = host.querySelector<HTMLElement>('.notification-bar');
    expect(bar?.classList.contains('notification-bar--container')).toBe(true);
    expect(bar?.classList.contains('notification-bar--has-actions')).toBe(true);
    expect(bar?.getAttribute('role')).toBe('status');
    expect(bar?.querySelector('[data-test-undo="true"]')?.textContent).toBe('撤回');
  });
});

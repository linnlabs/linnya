// @vitest-environment jsdom

import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createPinia } from 'pinia';
import { createApp, nextTick, type App } from 'vue';
import GlobalNotificationBar from './GlobalNotificationBar.vue';
import { useNotificationStore } from '../store/notificationStore';
import { startNotificationAutoDismissal } from '../orchestration/startNotificationAutoDismissal';

let app: App;
let host: HTMLDivElement;

beforeEach(() => {
  vi.useFakeTimers();
  host = document.createElement('div');
  document.body.appendChild(host);
  app = createApp(GlobalNotificationBar);
  app.use(createPinia());
  app.onUnmount(startNotificationAutoDismissal());
  app.mount(host);
});

afterEach(() => {
  app.unmount();
  host.remove();
  vi.useRealTimers();
});

it('悬停与键盘焦点各自暂停，二者都离开后只走剩余时间', async () => {
  const store = useNotificationStore();
  store.show('操作失败', 'error');
  store.show('完成', 'success');
  await nextTick();
  const bar = host.querySelector('[role="alert"]')!;
  const button = bar.querySelector('button')!;
  vi.advanceTimersByTime(3000);
  bar.dispatchEvent(new MouseEvent('mouseenter'));
  await nextTick();
  vi.advanceTimersByTime(12000);
  expect(store.visible.map(item => item.message)).toEqual(['操作失败']);
  button.focus();
  bar.dispatchEvent(new MouseEvent('mouseleave'));
  await nextTick();
  vi.advanceTimersByTime(12000);
  button.blur();
  await nextTick();
  vi.advanceTimersByTime(6999);
  expect(store.visible).toHaveLength(1);
  vi.advanceTimersByTime(1);
  expect(store.visible).toHaveLength(0);
});

it('键盘聚焦期间合并保持焦点，离开后按新请求重新计时', async () => {
  const store = useNotificationStore();
  store.show('提醒', 'warning');
  await nextTick();
  const close = host.querySelector('button')!;
  close.focus();
  await nextTick();
  vi.advanceTimersByTime(9000);
  expect(store.visible).toHaveLength(1);
  store.show('提醒', 'warning');
  await nextTick();
  vi.advanceTimersByTime(9000);
  expect(document.activeElement).toBe(close);
  close.blur();
  await nextTick();
  vi.advanceTimersByTime(7999);
  expect(store.visible).toHaveLength(1);
  vi.advanceTimersByTime(1);
  expect(store.visible).toHaveLength(0);
});

it('重试先关闭原报错，重试仍失败则留下新报错，手动关闭不执行回调', async () => {
  const store = useNotificationStore();
  const retry = vi.fn(() => { showFailure(); });
  function showFailure() {
    store.show('未保存', 'error', { action: { label: '重试', onClick: retry }, persistent: true });
  }
  showFailure();
  await nextTick();
  host.querySelector('button')?.click();
  await nextTick();
  expect(retry).toHaveBeenCalledOnce();
  expect(store.visible).toHaveLength(1);
  host.querySelector<HTMLButtonElement>('button[aria-label]')?.click();
  expect(store.visible).toHaveLength(0);
  expect(retry).toHaveBeenCalledOnce();
});

it('同文的两份失败可分别恢复，重复失败只替换自己的原因和操作', async () => {
  const store = useNotificationStore();
  const a = { recoveryKey: 'save:a' };
  const b = { recoveryKey: 'save:b' };
  const retry = vi.fn();
  store.show('保存失败', 'error', a);
  store.show('保存失败', 'error', b);
  await nextTick();
  const alerts = () => host.querySelectorAll('[role="alert"]');
  expect(alerts()).toHaveLength(2);
  const first = alerts()[0];
  store.show('版本冲突', 'error', { ...a, action: { label: '重试', onClick: retry } });
  await nextTick();
  vi.runAllTimers();
  expect(alerts()).toHaveLength(2);
  expect(alerts()[0]).toBe(first);
  expect(first?.textContent).toContain('版本冲突');
  store.hide(b.recoveryKey);
  await nextTick();
  expect(alerts()).toHaveLength(1);
  first?.querySelector('button')?.click();
  expect(retry).toHaveBeenCalledOnce();
  expect(store.visible).toEqual([]);
});

it('候补与停机期间已恢复的失败不会在空位出现后补弹', async () => {
  const store = useNotificationStore();
  for (const recoveryKey of ['a', 'b', 'c', 'd']) store.show('保存失败', 'error', { recoveryKey });
  store.hide('d');
  store.setErrorsSuppressed(true);
  store.hide('a');
  store.setErrorsSuppressed(false);
  await nextTick();
  expect(host.querySelectorAll('[role="alert"]')).toHaveLength(2);
  expect(store.visible.map(item => item.recoveryKey)).toEqual(['b', 'c']);
});

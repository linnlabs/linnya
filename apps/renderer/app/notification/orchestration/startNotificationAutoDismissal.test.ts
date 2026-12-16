import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { useBackendHealthStore } from '../../backend-health/store/backendHealthStore';
import { startNotificationAutoDismissal } from './startNotificationAutoDismissal';
import { useNotificationStore } from '../store/notificationStore';

let stop: () => void;
const messages = () => useNotificationStore().visible.map(item => item.message);

beforeEach(() => {
  setActivePinia(createPinia());
  vi.useFakeTimers();
  stop = startNotificationAutoDismissal();
});

afterEach(() => {
  stop();
  vi.useRealTimers();
});

describe('全局通知生命周期', () => {
  it.each([['success', 4000], ['info', 4000], ['warning', 8000], ['error', 10000]] as const)(
    '%s 按类型到期', (type, duration) => {
      useNotificationStore().show('提示', type);
      vi.advanceTimersByTime(duration - 1);
      expect(messages()).toEqual(['提示']);
      vi.advanceTimersByTime(1);
      expect(messages()).toEqual([]);
    },
  );

  it('同一操作合并到最下方重新计时，其他通知继续原计时', () => {
    const store = useNotificationStore();
    const onClick = vi.fn();
    store.show('导出', 'info', { action: { label: '打开', onClick } });
    store.show('导出', 'success');
    vi.advanceTimersByTime(3000);
    store.show('导出', 'info', { action: { label: '打开', onClick } });
    expect(store.visible.map(item => item.type)).toEqual(['success', 'info']);
    vi.advanceTimersByTime(1000);
    expect(messages()).toEqual(['导出']);
    store.show('导出', 'info', { action: { label: '打开', onClick: vi.fn() } });
    expect(messages()).toHaveLength(2);
    vi.advanceTimersByTime(3000);
    expect(messages()).toHaveLength(1);
    vi.advanceTimersByTime(1000);
    expect(messages()).toEqual([]);
  });

  it('满三条先移走最早的短提示，保留报错不被挤掉也不会因重复提交而降级', () => {
    const store = useNotificationStore();
    store.show('未保存', 'error', { persistent: true });
    store.show('未保存', 'error');
    store.show('旧报错', 'error');
    store.show('提醒', 'warning');
    store.show('最新');
    expect(messages()).toEqual(['未保存', '提醒', '最新']);
    vi.runAllTimers();
    expect(messages()).toEqual(['未保存']);
  });

  it('全部待处理时后续报错等空位，过时短提示不补弹', () => {
    const store = useNotificationStore();
    for (const text of ['甲', '乙', '丙', '丁']) store.show(text, 'error', { persistent: true });
    store.show('短提示');
    store.show('甲', 'error', { persistent: true });
    expect(messages()).toEqual(['甲', '乙', '丙']);
    store.hide(store.visible[0]!.id);
    expect(messages()).toEqual(['乙', '丙', '丁']);
    store.hide(store.visible[0]!.id);
    expect(messages()).toEqual(['丙', '丁']);
  });

  it('停机清掉临时报错，重启期间不接纳新报错，恢复只保留原来待处理的问题', () => {
    const store = useNotificationStore();
    const health = useBackendHealthStore();
    store.show('未保存', 'error', { persistent: true });
    store.show('请求超时', 'error');
    health.applyStatus('restarting');
    store.show('连接失败', 'error');
    health.applyStatus('stopped');
    store.show('已停止', 'error', { persistent: true });
    store.show('查看日志', 'warning');
    expect(messages()).toEqual(['查看日志']);
    health.applyStatus('ok');
    expect(messages()).toEqual(['未保存', '查看日志']);
    store.show('新错误', 'error');
    expect(messages()).toEqual(['未保存', '查看日志', '新错误']);
  });

  it('应用卸载后停止自动关闭', () => {
    useNotificationStore().show('停止前');
    stop();
    vi.runAllTimers();
    expect(messages()).toEqual(['停止前']);
  });
});

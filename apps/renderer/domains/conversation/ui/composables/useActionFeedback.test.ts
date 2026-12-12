import { effectScope } from 'vue';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useActionFeedback } from './useActionFeedback';

describe('对话行操作反馈', () => {
  afterEach(() => { vi.useRealTimers(); });

  it('重复复制后从最后一次成功算两秒，行卸载后迟到的结果不再启动计时', () => {
    vi.useFakeTimers();
    const scope = effectScope();
    const copy = scope.run(() => useActionFeedback<string | null>(null));
    if (!copy) throw new Error('未创建行作用域');
    copy.show('first', 2000);
    vi.advanceTimersByTime(1500);
    copy.show('second', 2000);
    vi.advanceTimersByTime(500);
    expect(copy.feedback.value).toBe('second');
    vi.advanceTimersByTime(1500);
    expect(copy.feedback.value).toBeNull();
    copy.show('third', 2000);
    scope.stop();
    copy.show('late', 2000);
    expect(vi.getTimerCount()).toBe(0);
    expect(copy.feedback.value).toBe('third');
  });

  it('新转存正在进行时不会被上一次的反馈计时隐藏，失败提示从返回时起保留三秒', () => {
    vi.useFakeTimers();
    const scope = effectScope();
    scope.run(() => {
      const status = useActionFeedback(false);
      status.show(true);
      status.resetAfter(2000);
      vi.advanceTimersByTime(1500);
      status.show(true);
      vi.advanceTimersByTime(2500);
      expect(status.feedback.value).toBe(true);
      status.resetAfter(3000);
      vi.advanceTimersByTime(2999);
      expect(status.feedback.value).toBe(true);
      vi.advanceTimersByTime(1);
      expect(status.feedback.value).toBe(false);
    });
    scope.stop();
  });
});

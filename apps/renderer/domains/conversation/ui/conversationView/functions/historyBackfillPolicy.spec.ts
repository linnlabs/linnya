import { describe, expect, it } from 'vitest';
import { resolveLoadBeforeRequest, shouldTriggerLoadAfter, shouldTriggerLoadBefore } from './historyBackfillPolicy';

describe('shouldTriggerLoadBefore', () => {
  it('triggers before the top reaches the larger of two viewports and quarter scroll height', () => {
    expect(shouldTriggerLoadBefore({
      scrollTop: 2_499,
      viewportHeight: 800,
      scrollHeight: 10_000,
      scrollMode: 'anchored',
      hasMoreBefore: true,
      windowStatus: 'ready',
      loadingMode: null,
      isNavigating: false,
    })).toBe(true);

    expect(shouldTriggerLoadBefore({
      scrollTop: 2_500,
      viewportHeight: 800,
      scrollHeight: 10_000,
      scrollMode: 'anchored',
      hasMoreBefore: true,
      windowStatus: 'ready',
      loadingMode: null,
      isNavigating: false,
    })).toBe(false);

    expect(shouldTriggerLoadBefore({
      scrollTop: 799,
      viewportHeight: 800,
      scrollHeight: 10_000,
      scrollMode: 'anchored',
      hasMoreBefore: false,
      windowStatus: 'ready',
      loadingMode: null,
      isNavigating: false,
    })).toBe(false);

    expect(shouldTriggerLoadBefore({
      scrollTop: 799,
      viewportHeight: 800,
      scrollHeight: 10_000,
      scrollMode: 'anchored',
      hasMoreBefore: true,
      windowStatus: 'loading',
      loadingMode: 'before',
      isNavigating: false,
    })).toBe(false);

    expect(shouldTriggerLoadBefore({
      scrollTop: 799,
      viewportHeight: 800,
      scrollHeight: 10_000,
      scrollMode: 'follow-bottom',
      hasMoreBefore: true,
      windowStatus: 'ready',
      loadingMode: null,
      isNavigating: false,
    })).toBe(false);

    expect(shouldTriggerLoadBefore({
      scrollTop: 799,
      viewportHeight: 800,
      scrollHeight: 10_000,
      scrollMode: 'anchored',
      hasMoreBefore: true,
      windowStatus: 'ready',
      loadingMode: null,
      isNavigating: true,
    })).toBe(false);
  });
});

describe('shouldTriggerLoadAfter', () => {
  it('triggers symmetrically near the bottom while the window is ready', () => {
    expect(shouldTriggerLoadAfter({
      scrollTop: 6_701,
      viewportHeight: 800,
      scrollHeight: 10_000,
      scrollMode: 'anchored',
      hasMoreAfter: true,
      windowStatus: 'ready',
      loadingMode: null,
      isNavigating: false,
    })).toBe(true);

    expect(shouldTriggerLoadAfter({
      scrollTop: 6_700,
      viewportHeight: 800,
      scrollHeight: 10_000,
      scrollMode: 'anchored',
      hasMoreAfter: true,
      windowStatus: 'ready',
      loadingMode: null,
      isNavigating: false,
    })).toBe(false);

    expect(shouldTriggerLoadAfter({
      scrollTop: 6_701,
      viewportHeight: 800,
      scrollHeight: 10_000,
      scrollMode: 'anchored',
      hasMoreAfter: true,
      windowStatus: 'ready',
      loadingMode: null,
      isNavigating: true,
    })).toBe(false);

    expect(shouldTriggerLoadAfter({
      scrollTop: 6_701,
      viewportHeight: 800,
      scrollHeight: 10_000,
      scrollMode: 'follow-bottom',
      hasMoreAfter: true,
      windowStatus: 'ready',
      loadingMode: null,
      isNavigating: false,
    })).toBe(true);
  });
});

describe('resolveLoadBeforeRequest', () => {
  const opened = {
    scrollTop: 0,
    viewportHeight: 800,
    scrollHeight: 120,
    scrollMode: 'follow-bottom',
    hasMoreBefore: true,
    windowStatus: 'ready',
    loadingMode: null,
    isNavigating: false,
    leadingRowsCollapsed: true,
  } as const;

  it('过程收起后内容不足一屏：用户没法滚动，界面自己往前补，并且不裁尾部', () => {
    // 刚打开一段长运行：只剩“已工作”一行和最终回答。
    expect(resolveLoadBeforeRequest(opened)).toEqual({ keepTail: true });
    // 用户消息和更早的轮次补进来之后仍不足一屏，继续补；这时开头已经不是收起的过程。
    expect(resolveLoadBeforeRequest({ ...opened, leadingRowsCollapsed: false })).toEqual({ keepTail: true });
    expect(resolveLoadBeforeRequest({ ...opened, hasMoreBefore: false })).toBeNull();
    expect(resolveLoadBeforeRequest({ ...opened, loadingMode: 'before' })).toBeNull();
  });

  it('内容超过一屏时仍由用户往上滚触发；开头是收起的过程时不裁尾部，否则照常翻页', () => {
    const scrollable = { ...opened, scrollHeight: 3_000 };
    // 停在底部跟随新内容时不提前加载。
    expect(resolveLoadBeforeRequest(scrollable)).toBeNull();
    expect(resolveLoadBeforeRequest({ ...scrollable, scrollMode: 'anchored' })).toEqual({ keepTail: true });
    expect(resolveLoadBeforeRequest({ ...scrollable, scrollMode: 'anchored', leadingRowsCollapsed: false }))
      .toEqual({ keepTail: false });
    expect(resolveLoadBeforeRequest({
      ...scrollable, scrollMode: 'anchored', scrollTop: 2_600, scrollHeight: 10_000, leadingRowsCollapsed: false,
    })).toBeNull();
  });
});

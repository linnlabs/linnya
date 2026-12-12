import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createWindowFirstPaintRevealController } from './createWindowFirstPaintRevealController';

describe('createWindowFirstPaintRevealController', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('首帧就绪时立即揭示主窗口且只揭示一次，后续不再触发兜底定时器', () => {
    const showWindow = vi.fn();
    const controller = createWindowFirstPaintRevealController({ showWindow });

    expect(controller.isRevealed()).toBe(false);
    controller.markReadyToShow();
    expect(showWindow).not.toHaveBeenCalled();

    controller.markFirstPaintReady();
    expect(controller.isRevealed()).toBe(true);
    expect(showWindow).toHaveBeenCalledTimes(1);
    expect(showWindow).toHaveBeenCalledWith({ focus: false });

    // 重复信号和兜底定时器都不会再次触发 show
    controller.markFirstPaintReady();
    vi.advanceTimersByTime(10_000);
    expect(showWindow).toHaveBeenCalledTimes(1);
  });

  it('ready-to-show 后若首帧信号缺失，在短兜底超时后自动揭示', () => {
    const showWindow = vi.fn();
    const controller = createWindowFirstPaintRevealController({
      showWindow,
      readyToShowFallbackMs: 1_200,
      hardFallbackMs: 5_000,
    });

    controller.markReadyToShow();
    vi.advanceTimersByTime(1_199);
    expect(showWindow).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1);
    expect(controller.isRevealed()).toBe(true);
    expect(showWindow).toHaveBeenCalledTimes(1);
    expect(showWindow).toHaveBeenCalledWith({ focus: false });
  });

  it('即使 ready-to-show 始终未触发，绝对超时兜底也能保证窗口可见', () => {
    const showWindow = vi.fn();
    const controller = createWindowFirstPaintRevealController({
      showWindow,
      hardFallbackMs: 5_000,
    });

    vi.advanceTimersByTime(5_000);
    expect(controller.isRevealed()).toBe(true);
    expect(showWindow).toHaveBeenCalledTimes(1);
  });

  it('加载失败时立即揭示窗口便于呈现错误状态', () => {
    const showWindow = vi.fn();
    const controller = createWindowFirstPaintRevealController({ showWindow });

    controller.markLoadFailed();
    expect(controller.isRevealed()).toBe(true);
    expect(showWindow).toHaveBeenCalledTimes(1);
  });

  it('首帧前收到显式激活请求会记录聚焦意图，首帧后再次请求立即显示并聚焦', () => {
    const showWindow = vi.fn();
    const controller = createWindowFirstPaintRevealController({ showWindow });

    controller.requestReveal();
    expect(showWindow).not.toHaveBeenCalled();

    controller.markFirstPaintReady();
    expect(showWindow).toHaveBeenCalledTimes(1);
    expect(showWindow).toHaveBeenLastCalledWith({ focus: true });

    controller.requestReveal();
    expect(showWindow).toHaveBeenCalledTimes(2);
    expect(showWindow).toHaveBeenLastCalledWith({ focus: true });
  });

  it('窗口销毁后清理全部兜底定时器且不再调用 showWindow', () => {
    const showWindow = vi.fn();
    const controller = createWindowFirstPaintRevealController({ showWindow });

    controller.markReadyToShow();
    controller.dispose();
    vi.advanceTimersByTime(10_000);
    controller.markFirstPaintReady();
    controller.requestReveal();
    expect(showWindow).not.toHaveBeenCalled();
  });
});

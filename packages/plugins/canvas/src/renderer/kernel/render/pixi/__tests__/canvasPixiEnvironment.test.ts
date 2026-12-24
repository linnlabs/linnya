// @vitest-environment jsdom
import { afterAll, afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Container, Ticker, WebGLRenderer } from 'pixi.js';
import { drivePixiSchedulerByFrames } from '../canvasPixiEnvironment';

vi.hoisted(() => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
});

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());
afterAll(() => vi.restoreAllMocks());

it('画布停着时没有常开的动画循环；每画一帧推动一次 Pixi 的内部调度', () => {
  const renderer = new WebGLRenderer();
  drivePixiSchedulerByFrames(renderer);
  // Pixi 的调度系统在初始化时接的就是这里；有了监听，默认会一直跟着屏幕刷新回调。
  const scheduled = vi.fn();
  Ticker.system.add(scheduled);
  vi.advanceTimersByTime(1_000);
  expect(vi.getTimerCount()).toBe(0);
  expect(scheduled).not.toHaveBeenCalled();

  renderer.runners.prerender.emit({ container: new Container() });
  expect(scheduled).toHaveBeenCalledOnce();
  vi.advanceTimersByTime(1_000);
  expect(vi.getTimerCount()).toBe(0);
  Ticker.system.remove(scheduled);
});

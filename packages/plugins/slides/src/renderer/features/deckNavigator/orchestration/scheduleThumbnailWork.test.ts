// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { scheduleThumbnailWork } from './scheduleThumbnailWork';

let idle: (() => void) | undefined;

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('requestIdleCallback', (work: () => void) => {
    idle = work;
    return 1;
  });
  vi.stubGlobal('cancelIdleCallback', () => { idle = undefined; });
});

afterEach(() => {
  idle = undefined;
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it('缩略图先让主舞台绘制一帧，空闲时已绘制的缩略图不在期限到达时重绘', () => {
  const render = vi.fn();
  scheduleThumbnailWork(render);
  expect(idle).toBeUndefined();
  vi.advanceTimersToNextFrame();
  idle?.();
  expect(render).toHaveBeenCalledOnce();
  vi.advanceTimersByTime(100);
  expect(render).toHaveBeenCalledOnce();
});

it('持续忙碌时从主舞台出帧起最多等 100 ms，再空闲也只绘制一次', () => {
  const render = vi.fn();
  scheduleThumbnailWork(render);
  vi.advanceTimersToNextFrame();
  vi.advanceTimersByTime(99);
  expect(render).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  expect(render).toHaveBeenCalledOnce();
  expect(idle).toBeUndefined();
});

it('出帧前或等待空闲时清空队列，都不再绘制', () => {
  const render = vi.fn();
  const cancelFrame = scheduleThumbnailWork(render);
  cancelFrame();
  vi.advanceTimersToNextFrame();
  expect(idle).toBeUndefined();
  const cancelIdle = scheduleThumbnailWork(render);
  vi.advanceTimersToNextFrame();
  cancelIdle();
  expect(idle).toBeUndefined();
  vi.advanceTimersByTime(100);
  expect(render).not.toHaveBeenCalled();
});

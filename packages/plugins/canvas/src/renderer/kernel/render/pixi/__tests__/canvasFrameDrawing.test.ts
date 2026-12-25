// @vitest-environment jsdom
import { Application } from 'pixi.js';
import { afterEach, expect, it, vi } from 'vitest';
import { CanvasFrameDrawing } from '../CanvasFrameDrawing';
import type { CanvasFrameDrawingOptions } from '../definitions/canvasFrameDrawing';

// 原生 GPU 的像素与吞吐由 Electron probe 负责；这里只替换图形端口，验证时序和取消。
vi.mock('../CanvasIdentityAtlas', () => ({
  CanvasIdentityAtlasCapacityError: class extends Error {},
}));
vi.mock('pixi.js', () => {
  return {
    Rectangle: class {
      constructor(
        readonly x: number,
        readonly y: number,
        readonly width: number,
        readonly height: number
      ) {}
    },
    Application: class {
      readonly canvas = document.createElement('canvas');
      readonly stage = {};
      readonly renderer = {
        resolution: 2,
        resize: vi.fn(),
        extract: { base64: vi.fn(async () => 'data:image/png;base64,test') },
      };
      readonly render = vi.fn();
    },
  };
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
const frameText: CanvasFrameDrawingOptions['text'] = {
  restoring: () => '',
  titlesLimited: () => '',
  software: () => '',
};

it('缺失身份牌先在独立任务准备，纯绘制帧只消费结果；销毁取消待办', () => {
  vi.useFakeTimers();
  const frames = new Map<number, FrameRequestCallback>();
  let nextFrame = 0,
    pending = true;
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    frames.set(++nextFrame, callback);
    return nextFrame;
  });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id));
  const app = new Application();
  const flush = vi.fn(() => {
    pending = false;
  });
  const drawing = new CanvasFrameDrawing(app, {
    readIdentities: () => ({ needsPreparation: () => pending, flush }),
    buffer: { allocatedWidth: 100, floorWidth: () => 0 },
    readCaptureFrame: () => ({ width: 100, height: 80, background: 0xf2f3ee }),
    software: false,
    text: frameText,
    lost() {},
    restored() {},
  });
  drawing.schedule();
  drawing.schedule();
  expect(flush).not.toHaveBeenCalled();
  expect(frames.size).toBe(0);
  vi.runOnlyPendingTimers();
  expect(flush).toHaveBeenCalledOnce();
  expect(flush).toHaveBeenCalledWith(2);
  expect(frames.size).toBe(1);
  expect(app.render).not.toHaveBeenCalled();
  const frame = frames.get(1);
  frames.delete(1);
  frame?.(10);
  expect(app.render).toHaveBeenCalledOnce();
  expect(drawing.readRenderCount()).toBe(1);
  expect(flush).toHaveBeenCalledOnce();
  drawing.schedule();
  drawing.stop();
  const remove = vi.fn();
  drawing.dispose(remove);
  expect(frames.size).toBe(0);
  expect(remove).toHaveBeenCalledOnce();
  pending = true;
  drawing.schedule();
  vi.runOnlyPendingTimers();
  expect(flush).toHaveBeenCalledOnce();
});

it('出图在准备后读取当前尺寸，出图期间丢失并恢复的上下文仍使该次出图失败', async () => {
  const app = new Application();
  let size = 80;
  let finish: (value: string) => void = () => {
    throw new Error('capture_not_started');
  };
  const capture = vi.spyOn(app.renderer.extract, 'base64').mockImplementation(
    () =>
      new Promise<string>(resolve => {
        finish = resolve;
      })
  );
  const notices: string[] = [];
  const drawing = new CanvasFrameDrawing(app, {
    readIdentities: () => ({
      needsPreparation: () => false,
      flush: () => {
        size = 120;
      },
    }),
    buffer: { allocatedWidth: size, floorWidth: () => 0 },
    readCaptureFrame: () => ({ width: size, height: 60, background: 0x222723 }),
    software: false,
    text: frameText,
    lost: () => notices.push('lost'),
    restored: () => notices.push('restored'),
  });
  const result = drawing.captureImage('jpeg', 0.8);
  expect(capture).toHaveBeenCalledWith(
    expect.objectContaining({
      frame: expect.objectContaining({ width: 120, height: 60 }),
      format: 'jpg',
      clearColor: '#222723',
    })
  );
  app.canvas.dispatchEvent(new Event('webglcontextlost', { cancelable: true }));
  // 丢失当场就要作废位图：恢复前若有人读回卡面，读到的是空白，还会被记到磁盘上。
  expect(notices).toEqual(['lost']);
  app.canvas.dispatchEvent(new Event('webglcontextrestored'));
  expect(notices).toEqual(['lost', 'restored']);
  finish('data:image/jpeg;base64,old');
  await expect(result).rejects.toThrow('canvas_graphics_context_lost');
  drawing.stop();
  drawing.dispose(() => {});
});

it('改画布尺寸当场出帧：取消已排的动画帧，身份牌待准备时当场准备后同样出帧', () => {
  vi.useFakeTimers();
  const frames = new Map<number, FrameRequestCallback>();
  let nextFrame = 0,
    pending = false;
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    frames.set(++nextFrame, callback);
    return nextFrame;
  });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id));
  const app = new Application();
  const flush = vi.fn(() => {
    pending = false;
  });
  const drawing = new CanvasFrameDrawing(app, {
    readIdentities: () => ({ needsPreparation: () => pending, flush }),
    buffer: { allocatedWidth: 100, floorWidth: () => 0 },
    readCaptureFrame: () => ({ width: 100, height: 80, background: 0xf2f3ee }),
    software: false,
    text: frameText,
    lost() {},
    restored() {},
  });
  drawing.schedule();
  expect(frames.size).toBe(1);
  drawing.drawNow();
  expect(app.render).toHaveBeenCalledOnce();
  expect(frames.size).toBe(0);
  // 画布变宽露出新标题：缓冲已被清空，不能把这一帧留给分帧准备。
  pending = true;
  drawing.schedule();
  expect(vi.getTimerCount()).toBe(1);
  drawing.drawNow();
  expect(flush).toHaveBeenCalledOnce();
  expect(app.render).toHaveBeenCalledTimes(2);
  expect(frames.size).toBe(0);
  expect(vi.getTimerCount()).toBe(0);
});

it('改画布尺寸时身份牌准备失败：仍出一帧清掉空白，原错误按未捕获错误上报而不打断调用方', () => {
  vi.stubGlobal('requestAnimationFrame', () => 1);
  vi.stubGlobal('cancelAnimationFrame', () => undefined);
  const reported = vi.fn();
  vi.stubGlobal('reportError', reported);
  const app = new Application();
  const failure = new Error('identity_preparation_failed');
  const drawing = new CanvasFrameDrawing(app, {
    readIdentities: () => ({
      needsPreparation: () => true,
      flush: () => {
        throw failure;
      },
    }),
    buffer: { allocatedWidth: 100, floorWidth: () => 0 },
    readCaptureFrame: () => ({ width: 100, height: 80, background: 0xf2f3ee }),
    software: false,
    text: frameText,
    lost() {},
    restored() {},
  });
  expect(() => drawing.drawNow()).not.toThrow();
  expect(app.render).toHaveBeenCalledOnce();
  expect(reported).toHaveBeenCalledExactlyOnceWith(failure);
});

it('改显示尺寸交给缓冲管理：连续变化时留余量，精确调用收回，尺寸不小于1', () => {
  const app = new Application();
  const drawing = new CanvasFrameDrawing(app, {
    readIdentities: () => ({ needsPreparation: () => false, flush: () => undefined }),
    buffer: { allocatedWidth: 100, floorWidth: () => 0 },
    readCaptureFrame: () => ({ width: 100, height: 80, background: 0xf2f3ee }),
    software: false,
    text: frameText,
    lost() {},
    restored() {},
  });
  drawing.resize(120, 80, undefined, true);
  expect(app.renderer.resize).toHaveBeenLastCalledWith(120 + 512, 80, 2);
  drawing.resize(120, 80, undefined, false);
  expect(app.renderer.resize).toHaveBeenLastCalledWith(120, 80, 2);
  drawing.resize(0, 0, undefined, false);
  expect(app.renderer.resize).toHaveBeenLastCalledWith(1, 1, 2);
});

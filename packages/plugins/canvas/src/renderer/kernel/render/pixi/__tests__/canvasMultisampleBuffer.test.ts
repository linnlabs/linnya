import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { WebGLRenderer } from 'pixi.js';
import { CanvasMultisampleBuffer } from '../CanvasMultisampleBuffer';

// 像素由 Electron 视觉探针核对；这里只看缓冲什么时候建、什么时候还。
const state = vi.hoisted(() => ({
  size: { width: 200, height: 100 },
  live: new Set<object>(),
  sizes: [] as number[][],
  flushed: 0,
  resolved: 0,
  screen: {},
  root: {} as { framebuffer?: object; depthStencilRenderBuffer?: object },
}));
vi.mock('pixi.js', async importOriginal => {
  const { SystemRunner } = await importOriginal<typeof import('pixi.js')>();
  const create = () => {
    const object = {};
    state.live.add(object);
    return object;
  };
  const remove = (object: object) => {
    if (!state.live.delete(object)) throw new Error('deleted_twice');
  };
  return {
    WebGLRenderer: class {
      readonly runners = {
        prerender: new SystemRunner('prerender'),
        postrender: new SystemRunner('postrender'),
        contextChange: new SystemRunner('contextChange'),
        destroy: new SystemRunner('destroy'),
      };
      readonly gl = {
        get drawingBufferWidth() {
          return state.size.width;
        },
        get drawingBufferHeight() {
          return state.size.height;
        },
        createFramebuffer: create,
        createRenderbuffer: create,
        deleteFramebuffer: remove,
        deleteRenderbuffer: remove,
        bindFramebuffer() {},
        bindRenderbuffer() {},
        framebufferRenderbuffer() {},
        renderbufferStorageMultisample: (
          _t: number,
          _s: number,
          _f: number,
          w: number,
          h: number
        ) => state.sizes.push([w, h]),
        blitFramebuffer: () => state.resolved++,
        invalidateFramebuffer() {},
        flush: () => state.flushed++,
      };
      readonly view = { renderTarget: state.screen };
      readonly renderTarget = { getGpuRenderTarget: () => state.root, resetState() {} };
    },
  };
});

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  state.size = { width: 200, height: 100 };
  state.live.clear();
  state.sizes.length = 0;
  state.flushed = 0;
  state.resolved = 0;
  state.root = {};
});

function attached() {
  const renderer = new WebGLRenderer();
  CanvasMultisampleBuffer.attach(renderer);
  const { runners } = renderer;
  return {
    /** 与 Pixi 一样，绘制前后各发一次；返回这一帧画进的帧缓冲。 */
    draw(target: object = state.screen) {
      runners.prerender.emit({ target });
      const { framebuffer } = state.root;
      runners.postrender.emit({ target });
      return framebuffer;
    },
    /** 旧上下文的对象全部失效，Pixi 也会为主画布换一份新记录。 */
    restoreContext() {
      state.live.clear();
      state.root = {};
      runners.contextChange.emit();
    },
    destroy: () => runners.destroy.emit(),
  };
}

it('连续画共用一份缓冲，停笔后归还并推动显卡执行，再画时重建', () => {
  const canvas = attached();
  const first = canvas.draw();
  vi.advanceTimersByTime(3_000);
  expect(canvas.draw()).toBe(first);
  vi.advanceTimersByTime(3_000);
  // 离上一帧还不到归还时间。
  expect(state.live.size).toBe(3);

  vi.advanceTimersByTime(3_000);
  expect(state.live.size).toBe(0);
  expect(state.flushed).toBe(1);

  expect(canvas.draw()).not.toBe(first);
  expect(state.live.size).toBe(3);
  canvas.destroy();
  expect(state.live.size).toBe(0);
  expect(vi.getTimerCount()).toBe(0);
});

it('画进纹理的出图不经过缓冲，也不推后归还', () => {
  const canvas = attached();
  canvas.draw({});
  expect(state.live.size).toBe(0);

  canvas.draw();
  vi.advanceTimersByTime(4_000);
  canvas.draw({});
  expect(state.resolved).toBe(1);
  vi.advanceTimersByTime(1_000);
  expect(state.live.size).toBe(0);
});

it('显示缓冲改尺寸后归还旧的，按新尺寸重建', () => {
  const canvas = attached();
  canvas.draw();
  state.size = { width: 300, height: 100 };
  canvas.draw();
  expect(state.sizes).toEqual([
    [200, 100],
    [200, 100],
    [300, 100],
    [300, 100],
  ]);
  expect(state.live.size).toBe(3);
});

it('上下文恢复后不删随旧上下文失效的缓冲，下一帧重建并交给新的主画布记录', () => {
  const canvas = attached();
  const lost = canvas.draw();
  canvas.restoreContext();
  vi.advanceTimersByTime(10_000);
  expect(state.flushed).toBe(0);

  const rebuilt = canvas.draw();
  expect(rebuilt).toBeDefined();
  expect(rebuilt).not.toBe(lost);
  expect(state.live.size).toBe(3);
});

// @vitest-environment jsdom
import { Application } from 'pixi.js';
import { afterEach, expect, it, vi } from 'vitest';
import { createPixiCanvasKernel } from '../createPixiCanvasKernel';
import { parkCanvasApplication, takeParkedCanvasApplication } from '../parkedCanvasApplication';
import { readCanvasGpuMode } from '../readCanvasGpuMode';
import { warmCanvasGraphicsPipeline } from '../warmCanvasGraphicsPipeline';

// 此处只验证 Pixi app（持有 WebGL 上下文）的所有权：初始化失败时释放、关闭后停放、下次打开复用；
// 真实像素与打开耗时由 Electron 门禁和探针覆盖。
const state = vi.hoisted(() => ({
  destroy: vi.fn(),
  init: vi.fn(async () => undefined),
  destroyStageChild: vi.fn(),
  contextLost: false,
  constructFailure: null as Error | null,
  created: 0,
  received: [] as unknown[],
}));
vi.mock('pixi.js/unsafe-eval', () => ({}));
vi.mock('pixi.js', () => {
  class WebGLRenderer {
    readonly context = {
      get isLost() {
        return state.contextLost;
      },
    };
    readonly resize = vi.fn();
  }
  return {
    WebGLRenderer,
    Application: class {
      readonly renderer = new WebGLRenderer();
      readonly canvas = document.createElement('canvas');
      readonly stage = { removeChildren: () => [{ destroy: state.destroyStageChild }] };
      constructor() {
        state.created++;
      }
      init = state.init;
      destroy = state.destroy;
    },
  };
});
vi.mock('../warmCanvasGraphicsPipeline', () => ({ warmCanvasGraphicsPipeline: vi.fn() }));
vi.mock('../readCanvasGpuMode', () => ({
  readCanvasGpuMode: vi.fn(() => ({ software: false, renderer: 'test-gpu' })),
}));
vi.mock('../PixiCanvasKernel', () => ({
  PixiCanvasKernel: class {
    constructor(app: unknown) {
      if (state.constructFailure) throw state.constructFailure;
      state.received.push(app);
    }
  },
}));

afterEach(() => {
  // 停放槽是模块级状态，每个用例后清空，避免上一个用例的 app 被下一个复用。
  state.contextLost = false;
  takeParkedCanvasApplication();
  state.constructFailure = null;
  state.created = 0;
  state.received.length = 0;
  vi.clearAllMocks();
});

const options = (width = 10, height = 10) => ({
  host: document.createElement('div'),
  width,
  height,
  resolution: 2,
});

it('离开项目释放未使用的预热应用；打开与预热重叠时只建一个上下文，接管后取消不误销毁', async () => {
  // 首开标记是每个 renderer 会话自己的状态，独立载入一次模块模拟新进程。
  vi.resetModules();
  const { createPixiCanvasKernel: open, prepareCanvasApplication: prepare } = await import('../createPixiCanvasKernel');
  const left = new AbortController();
  await prepare(left.signal);
  left.abort();
  expect(state.destroy).toHaveBeenCalledOnce();

  const next = new AbortController();
  const preparing = prepare(next.signal);
  const opening = open(options(30, 40));
  await Promise.all([preparing, opening]);
  next.abort();
  expect(state.created).toBe(2);
  expect(state.init).toHaveBeenCalledTimes(2);
  expect(state.received).toHaveLength(1);
  expect(state.destroy).toHaveBeenCalledOnce();
});

it('kernel 构造抛错时销毁已初始化的 Pixi app 并保留原异常', async () => {
  const failure = new Error('canvas_2d_unavailable');
  state.constructFailure = failure;
  await expect(createPixiCanvasKernel(options())).rejects.toBe(failure);
  expect(state.created).toBe(1);
  expect(state.destroy).toHaveBeenCalledOnce();
});

it('预热抛错时同样销毁 Pixi app', async () => {
  const failure = new Error('device_pipeline_failed');
  vi.mocked(warmCanvasGraphicsPipeline).mockImplementationOnce(() => {
    throw failure;
  });
  await expect(createPixiCanvasKernel(options())).rejects.toBe(failure);
  expect(state.destroy).toHaveBeenCalledOnce();
});

it('初始化成功后 app 的所有权交给 kernel，不被提前销毁', async () => {
  await createPixiCanvasKernel(options());
  expect(state.destroy).not.toHaveBeenCalled();
});

it('关闭后停放：释放场景、清掉元素上的旧属性并缩到 1×1；下次打开按新尺寸接上，不再初始化与预热', async () => {
  // 上一张画布用过的应用：元素上留着它的说明、连线中的类名与光标样式。
  const used = new Application();
  used.canvas.width = 20;
  used.canvas.setAttribute('aria-describedby', 'previous-description');
  used.canvas.className = 'connecting';
  used.canvas.style.cursor = 'grab';

  parkCanvasApplication(used);
  expect(state.destroyStageChild).toHaveBeenCalledWith({
    children: true,
    texture: false,
    context: true,
  });
  expect(used.renderer.resize).toHaveBeenLastCalledWith(1, 1, 1);
  expect(used.canvas.getAttributeNames()).toEqual(['width']);

  await createPixiCanvasKernel(options(30, 40));
  expect(state.received).toEqual([used]);
  expect(state.created).toBe(1);
  expect(state.init).not.toHaveBeenCalled();
  expect(warmCanvasGraphicsPipeline).not.toHaveBeenCalled();
  expect(used.renderer.resize).toHaveBeenLastCalledWith(30, 40, 2);
  expect(state.destroy).not.toHaveBeenCalled();
  // 询问 GPU 是同步调用，必须在恢复尺寸之前；放在之后就要等缓冲重新分配完。
  const [askedGpu] = vi.mocked(readCanvasGpuMode).mock.invocationCallOrder;
  const resized = vi.mocked(used.renderer.resize).mock.invocationCallOrder.at(-1);
  expect(askedGpu).toBeLessThan(resized ?? 0);
});

it('停放期间上下文丢失：取用时销毁它并新建', async () => {
  const used = new Application();
  parkCanvasApplication(used);
  state.contextLost = true;

  await createPixiCanvasKernel(options());
  expect(state.destroy).toHaveBeenCalledOnce();
  expect(state.created).toBe(2);
  expect(state.init).toHaveBeenCalledOnce();
  expect(state.received).not.toContain(used);
});

it('只停放一个：已有停放的应用时，再交还的那个直接销毁', () => {
  const first = new Application();
  const second = new Application();
  parkCanvasApplication(first);
  parkCanvasApplication(second);
  expect(state.destroy).toHaveBeenCalledOnce();
  expect(takeParkedCanvasApplication()).toBe(first);
  expect(takeParkedCanvasApplication()).toBeNull();
});

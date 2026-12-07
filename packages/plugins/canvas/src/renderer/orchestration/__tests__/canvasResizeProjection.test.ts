// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { ref } from 'vue';
import { installCanvasDisplayProjection } from '../installCanvasDisplayProjection';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function setup() {
  vi.useFakeTimers();
  let notify: () => void = () => undefined;
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: () => void) {
        notify = callback;
      }
      observe() {}
      disconnect() {}
    }
  );
  vi.stubGlobal('matchMedia', () => ({ addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal('devicePixelRatio', 2);
  const host = document.createElement('div');
  let width = 660;
  Object.defineProperty(host, 'clientWidth', { get: () => width });
  Object.defineProperty(host, 'clientHeight', { get: () => 864 });
  const resize = vi.fn(),
    viewportChanged = vi.fn(),
    refresh = vi.fn();
  const dispose = installCanvasDisplayProjection({
    host,
    session: { state: { projection: ref(null), snapshot: ref(null) } },
    kernel: {
      resize,
      setAppearance() {},
      setElements() {},
      setDocumentTitles() {},
      setThumbnailCards() {},
    },
    raster: { refresh },
    readAppearance: () => ({ dark: false, material: 'paper', overview: 'titles' }),
    preferences: { preferences: {} },
    ports: {},
    report() {},
    viewportChanged,
  } as never);
  return {
    resize,
    viewportChanged,
    refresh,
    dispose,
    resizeTo(next: number) {
      width = next;
      notify();
    },
  };
}

it('尺寸每次变化都按连续变化交给kernel，停下200ms后按精确尺寸再调一次', () => {
  const { resize, viewportChanged, refresh, resizeTo } = setup();
  resizeTo(664);
  resizeTo(700);
  expect(resize.mock.calls).toEqual([
    [664, 864, 2, true],
    [700, 864, 2, true],
  ]);
  expect(viewportChanged).toHaveBeenLastCalledWith({ width: 700, height: 864 });
  expect(refresh).toHaveBeenCalledTimes(2);
  vi.advanceTimersByTime(199);
  expect(resize).toHaveBeenCalledTimes(2);
  vi.advanceTimersByTime(1);
  expect(resize.mock.calls.at(-1)).toEqual([700, 864, 2]);
  expect(resize).toHaveBeenCalledTimes(3);
});

it('尺寸还在变就不收回，销毁取消待办', () => {
  const { resize, dispose, resizeTo } = setup();
  resizeTo(664);
  vi.advanceTimersByTime(150);
  resizeTo(700);
  vi.advanceTimersByTime(150);
  expect(resize).toHaveBeenCalledTimes(2);
  dispose();
  vi.advanceTimersByTime(1000);
  expect(resize).toHaveBeenCalledTimes(2);
});

it('首个快照到达时先执行 beforeFirstElements，再安装元素并触发首批补图，且只执行一次', () => {
  vi.useFakeTimers();
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    }
  );
  vi.stubGlobal('matchMedia', () => ({ addEventListener() {}, removeEventListener() {} }));
  const order: string[] = [];
  const projection = ref<{ snapshot: { elements: unknown[] }; cardChanges: unknown[] } | null>(
    null
  );
  const dispose = installCanvasDisplayProjection({
    host: document.createElement('div'),
    session: { state: { projection, snapshot: ref(null) } },
    kernel: {
      resize() {},
      setAppearance() {},
      setElements() {
        order.push('setElements');
      },
      setDocumentTitles() {},
      setThumbnailCards() {},
    },
    raster: {
      refresh() {
        order.push('refresh');
      },
    },
    readAppearance: () => ({ dark: false, material: 'paper', overview: 'titles' }),
    preferences: { preferences: {} },
    ports: {},
    report() {},
    beforeFirstElements() {
      order.push('beforeFirstElements');
    },
    viewportChanged() {},
  } as never);
  try {
    projection.value = { snapshot: { elements: [] }, cardChanges: [] };
    projection.value = { snapshot: { elements: [] }, cardChanges: [] };
    expect(order).toEqual([
      'beforeFirstElements',
      'setElements',
      'refresh',
      'setElements',
      'refresh',
    ]);
  } finally {
    dispose();
  }
});

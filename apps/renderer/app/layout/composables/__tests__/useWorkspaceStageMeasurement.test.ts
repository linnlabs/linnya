// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { createApp, defineComponent, h, nextTick, ref, type App } from 'vue';
import { useLayoutStore } from '../../store/layoutStore';
import { useWorkspaceStageMeasurement } from '../useWorkspaceStageMeasurement';

class FakeResizeObserver {
  static instances: FakeResizeObserver[] = [];

  readonly callback: ResizeObserverCallback;
  observed: Element[] = [];
  disconnected = false;

  constructor(callback: ResizeObserverCallback) {
    this.callback = callback;
    FakeResizeObserver.instances.push(this);
  }

  observe(target: Element): void {
    this.observed.push(target);
  }

  unobserve(): void {
    // 测试不涉及单个节点取消监听
  }

  disconnect(): void {
    this.disconnected = true;
  }

  emit(entries: ResizeObserverEntry[]): void {
    this.callback(entries, this);
  }
}

function makeResizeEntry(params: {
  readonly target: Element;
  readonly borderInlineSize?: number;
  readonly contentInlineSize?: number;
  readonly contentRectWidth: number;
}): ResizeObserverEntry {
  const rect = {
    x: 0,
    y: 0,
    width: params.contentRectWidth,
    height: 600,
    top: 0,
    left: 0,
    right: params.contentRectWidth,
    bottom: 600,
    toJSON: () => ({}),
  };
  return {
    target: params.target,
    contentRect: rect,
    borderBoxSize: params.borderInlineSize === undefined
      ? []
      : [{ inlineSize: params.borderInlineSize, blockSize: 600 }],
    contentBoxSize: params.contentInlineSize === undefined
      ? []
      : [{ inlineSize: params.contentInlineSize, blockSize: 600 }],
    devicePixelContentBoxSize: [],
  };
}

describe('useWorkspaceStageMeasurement', () => {
  const originalResizeObserver = globalThis.ResizeObserver;
  let app: App<Element> | undefined;
  let container: HTMLDivElement;

  beforeEach(() => {
    setActivePinia(createPinia());
    FakeResizeObserver.instances = [];
    globalThis.ResizeObserver = FakeResizeObserver;
    container = document.createElement('div');
    document.body.appendChild(container);
  });

  afterEach(() => {
    app?.unmount();
    app = undefined;
    container.remove();
    globalThis.ResizeObserver = originalResizeObserver;
  });

  it('在 ResizeObserver 回调中直接消费 entry 宽度，不重复调用 getBoundingClientRect()', async () => {
    const layoutStore = useLayoutStore();
    const stageElementRef = ref<HTMLElement | null>(null);
    const getBoundingClientRectSpy = vi.fn(() => ({
      x: 0,
      y: 0,
      width: 1140,
      height: 860,
      top: 0,
      left: 0,
      right: 1140,
      bottom: 860,
      toJSON: () => ({}),
    }));

    app = createApp(defineComponent({
      setup() {
        useWorkspaceStageMeasurement(stageElementRef);
        return () => h('div', {
          ref: (el: unknown) => {
            const element = el instanceof HTMLElement ? el : null;
            if (element) {
              element.getBoundingClientRect = getBoundingClientRectSpy;
            }
            stageElementRef.value = element;
          },
        });
      },
    }));

    app.mount(container);
    await nextTick();
    await nextTick();

    // 挂载阶段仅执行一次初始同步读取，避免首帧宽度为 0。
    expect(layoutStore.workspaceStageWidth).toBe(1140);
    expect(getBoundingClientRectSpy).toHaveBeenCalledTimes(1);
    expect(FakeResizeObserver.instances).toHaveLength(1);

    const observer = FakeResizeObserver.instances[0];
    const target = stageElementRef.value;
    if (!observer || !target) throw new Error('expected observer and target element');

    observer.emit([
      makeResizeEntry({ target, borderInlineSize: 980, contentInlineSize: 970, contentRectWidth: 960 }),
    ]);
    expect(layoutStore.workspaceStageWidth).toBe(980);
    expect(getBoundingClientRectSpy).toHaveBeenCalledTimes(1);

    observer.emit([
      makeResizeEntry({ target, contentInlineSize: 920, contentRectWidth: 900 }),
    ]);
    expect(layoutStore.workspaceStageWidth).toBe(920);

    observer.emit([
      makeResizeEntry({ target, contentRectWidth: 880 }),
    ]);
    expect(layoutStore.workspaceStageWidth).toBe(880);
    expect(getBoundingClientRectSpy).toHaveBeenCalledTimes(1);

    app.unmount();
    app = undefined;
    expect(observer.disconnected).toBe(true);
    expect(layoutStore.workspaceStageWidth).toBe(0);
  });
});

// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import {
  createApp,
  defineComponent,
  h,
  nextTick,
  type App,
} from 'vue';
import { useUIStore } from '@/shared/stores/ui';
import { useSidebarAnimationEvents } from '../useSidebarAnimationEvents';

describe('useSidebarAnimationEvents', () => {
  let app: App<Element>;
  let container: HTMLElement;
  let events: string[];
  let isSidebarAnimating: { readonly value: boolean };
  let emitSidebarTransitionEnd: (event: TransitionEvent) => void;

  const recordStart = () => events.push('start');
  const recordEnd = () => events.push('end');

  beforeEach(() => {
    setActivePinia(createPinia());
    events = [];
    window.addEventListener('sidebar-anim-start', recordStart);
    window.addEventListener('sidebar-anim-end', recordEnd);
    container = document.createElement('div');
    document.body.appendChild(container);
    app = createApp(defineComponent({
      setup() {
        ({ isSidebarAnimating, emitSidebarTransitionEnd } = useSidebarAnimationEvents());
        return () => h('div');
      },
    }));
    app.mount(container);
  });

  afterEach(() => {
    app.unmount();
    container.remove();
    document.body.classList.remove('panel-resizing');
    useUIStore().setSidebarResizing(false);
    window.removeEventListener('sidebar-anim-start', recordStart);
    window.removeEventListener('sidebar-anim-end', recordEnd);
  });

  it('等待真实 margin transitionend，并同步维护 CSS 过渡标记', async () => {
    expect(isSidebarAnimating.value).toBe(false);
    useUIStore().setSidebarVisible(false);
    expect(isSidebarAnimating.value).toBe(true);
    await nextTick();

    expect(events).toEqual(['start']);

    emitSidebarTransitionEnd({ propertyName: 'margin-left' } as TransitionEvent);
    expect(isSidebarAnimating.value).toBe(false);
    expect(events).toEqual(['start', 'end']);
  });

  it('侧边栏收起期间修改偏好宽度不会虚开过渡标记', async () => {
    useUIStore().setSidebarVisible(false);
    emitSidebarTransitionEnd({ propertyName: 'margin-left' } as TransitionEvent);
    events = [];

    useUIStore().setSidebarWidth(320);
    await nextTick();

    expect(isSidebarAnimating.value).toBe(false);
    expect(events).toEqual([]);
  });

  it('拖拽宽度禁用 CSS transition 时不会留下未结束的布局事务', async () => {
    document.body.classList.add('panel-resizing');
    useUIStore().setSidebarResizing(true);
    useUIStore().setSidebarWidth(320);
    await nextTick();
    useUIStore().setSidebarWidth(360);
    await nextTick();
    expect(events).toEqual(['start']);
    // 拖拽是逐帧硬夹紧的实时布局，不算 CSS 过渡：编辑器据此不进入“只排视口附近”的过渡模式。
    expect(isSidebarAnimating.value).toBe(false);

    useUIStore().setSidebarWidth(370);
    document.body.classList.remove('panel-resizing');
    useUIStore().setSidebarResizing(false);
    await nextTick();
    await nextTick();

    expect(events).toEqual(['start', 'end']);
  });

  it('取消拖动也结束布局事务，后续拖动可以重新开始', async () => {
    for (const width of [300, 400]) {
      document.body.classList.add('panel-resizing');
      useUIStore().setSidebarResizing(true);
      useUIStore().setSidebarWidth(width);
      await nextTick();
      document.body.classList.remove('panel-resizing');
      useUIStore().setSidebarResizing(false);
      await nextTick();
      await nextTick();
    }
    expect(events).toEqual(['start', 'end', 'start', 'end']);
  });
});

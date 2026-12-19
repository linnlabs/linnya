// @vitest-environment jsdom

import { computed, createApp, defineComponent, h, nextTick, ref, shallowRef, type App } from 'vue';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BaseMessage } from '../../../types';
import { useConversationScrollController } from './useConversationScrollController';
import { conversationVisualTurnIdFromUserMessageId } from '@app/schemas';

type Controller = ReturnType<typeof useConversationScrollController>;

function userMessage(id: string): BaseMessage {
  return { id, role: 'user', type: 'user_input', content: id, timestamp: 0 };
}

async function mountHarness() {
  const messages = shallowRef<BaseMessage[]>([userMessage('user-1')]);
  const resetKey = ref('conv-1');
  const initialRenderableContentKey = ref<string | null>('conv-1:turn-1');
  const conversationRef = ref<HTMLElement>();
  const scrollContainerRef = ref<HTMLElement>();
  const scrollToEnd = vi.fn();
  const scrollToVisualTurn = vi.fn(async () => true);
  const controllerHolder: { current?: Controller } = {};

  const Host = defineComponent({
    setup() {
      controllerHolder.current = useConversationScrollController({
        conversationRef,
        scrollContainerRef,
        messages: computed(() => messages.value),
        initialRenderableContentKey: computed(() => initialRenderableContentKey.value),
        scrollEndThreshold: computed(() => 16),
        resetKey: computed(() => resetKey.value),
        virtualizer: {
          scrollToEnd,
          scrollToVisualTurn,
          scrollToEndAndWait: async () => true,
          hasDecisionCardRow: () => false,
          isDecisionCardVisible: () => false,
          scrollToDecisionCard: async () => 'not-found',
        },
      });
      return () => h('div', { ref: conversationRef, tabindex: 0 });
    },
  });

  const container = document.createElement('div');
  document.body.appendChild(container);
  const app = createApp(Host);
  app.mount(container);

  const element = conversationRef.value;
  if (!element) throw new Error('controller harness did not mount');
  const metrics = { scrollTop: 0, scrollHeight: 1000, clientHeight: 300 };
  let domWriteCount = 0;
  Object.defineProperties(element, {
    scrollTop: {
      configurable: true,
      get: () => metrics.scrollTop,
      set: (value: number) => { domWriteCount += 1; metrics.scrollTop = value; },
    },
    scrollHeight: { configurable: true, get: () => metrics.scrollHeight },
    clientHeight: { configurable: true, get: () => metrics.clientHeight },
  });
  await nextTick();
  await nextTick();

  const controller = controllerHolder.current;
  if (!controller) throw new Error('controller harness did not mount');
  return {
    app,
    controller,
    element,
    messages,
    resetKey,
    initialRenderableContentKey,
    metrics,
    scrollToEnd,
    scrollToVisualTurn,
    readDomWriteCount: () => domWriteCount,
  };
}

describe('useConversationScrollController', () => {
  const mountedApps: App<Element>[] = [];

  beforeEach(() => {
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      callback(performance.now());
      return 1;
    });
    vi.stubGlobal('cancelAnimationFrame', vi.fn());
  });

  afterEach(() => {
    mountedApps.splice(0).forEach(app => app.unmount());
    document.body.innerHTML = '';
    vi.unstubAllGlobals();
  });

  it('只处理挂载和 ready 会话切换，不从消息末项角色猜测发送意图', async () => {
    const harness = await mountHarness();
    mountedApps.push(harness.app);
    const mountedCalls = harness.scrollToEnd.mock.calls.length;

    harness.initialRenderableContentKey.value = null;
    harness.resetKey.value = 'conv-2';
    await nextTick();
    harness.initialRenderableContentKey.value = 'conv-2:turn-80';
    await nextTick();
    await nextTick();
    const callsAfterConversationReady = harness.scrollToEnd.mock.calls.length;
    harness.messages.value = [...harness.messages.value, userMessage('user-2')];
    await nextTick();
    await nextTick();

    expect(callsAfterConversationReady).toBeGreaterThanOrEqual(mountedCalls + 1);
    expect(harness.scrollToEnd).toHaveBeenCalledTimes(callsAfterConversationReady);
    expect(harness.readDomWriteCount()).toBe(0);
  });

  it('只有真实用户滚动意图会离开 follow-bottom，virtualizer 的 scroll 事件不会误改模式', async () => {
    const harness = await mountHarness();
    mountedApps.push(harness.app);

    harness.metrics.scrollTop = 300;
    harness.element.dispatchEvent(new Event('scroll'));
    await nextTick();
    expect(harness.controller.mode.value).toBe('follow-bottom');
    expect(harness.controller.showScrollToBottomBtn.value).toBe(true);

    harness.element.dispatchEvent(new WheelEvent('wheel'));
    harness.metrics.scrollTop = 280;
    harness.element.dispatchEvent(new Event('scroll'));
    await nextTick();
    expect(harness.controller.mode.value).toBe('anchored');

    harness.metrics.scrollTop = 700;
    harness.element.dispatchEvent(new Event('scroll'));
    await nextTick();
    expect(harness.controller.mode.value).toBe('follow-bottom');
    expect(harness.controller.showScrollToBottomBtn.value).toBe(false);
  });

  it('停在底部点开一轮长过程：内容原地变长后出现回到底部按钮，滚动意图仍停在阅读位置', async () => {
    // DOM 变化按帧合并；同步回调的桩会让第一帧之后的变化都被当成“已有一帧在等”。
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => (
      window.setTimeout(() => callback(performance.now()), 0)
    ));
    const harness = await mountHarness();
    mountedApps.push(harness.app);
    const growContent = async (scrollHeight: number) => {
      // 点开过程只让内容在视口下方变长，视口不动，没有滚动事件。
      harness.metrics.scrollHeight = scrollHeight;
      harness.element.appendChild(document.createElement('div'));
      await new Promise(resolve => setTimeout(resolve, 10));
    };
    harness.metrics.scrollTop = 700;
    harness.element.dispatchEvent(new Event('scroll'));
    await nextTick();
    expect(harness.controller.showScrollToBottomBtn.value).toBe(false);

    // 跟随底部时追加的内容会被带到底部，这一帧不闪出按钮。
    await growContent(1200);
    expect(harness.controller.showScrollToBottomBtn.value).toBe(false);

    harness.metrics.scrollHeight = 1000;
    harness.controller.holdReadingPosition();
    await growContent(8000);
    expect(harness.controller.showScrollToBottomBtn.value).toBe(true);
    expect(harness.controller.mode.value).toBe('anchored');
  });

  it('手动回底和 timeline 跳转只发布 virtualizer 意图', async () => {
    const harness = await mountHarness();
    mountedApps.push(harness.app);
    const before = harness.scrollToEnd.mock.calls.length;

    harness.controller.scrollToBottomManual();
    await nextTick();
    expect(harness.scrollToEnd).toHaveBeenCalledTimes(before + 1);

    await harness.controller.scrollToVisualTurn(
      conversationVisualTurnIdFromUserMessageId('42'),
    );
    expect(harness.scrollToVisualTurn).toHaveBeenCalledWith('visual_turn_42', undefined);
    expect(harness.controller.mode.value).toBe('free');
    expect(harness.readDomWriteCount()).toBe(0);
  });

  it('决策卡定位在卡片离屏时取消待执行的初始落底并切到 free，已在视口内时不触发滚动', async () => {
    const scrollToEnd = vi.fn();
    const scrollToDecisionCard = vi.fn(async () => 'scrolled' as const);
    let visible = false;
    const resetKey = ref('conv-1');
    const initialRenderableContentKey = ref<string | null>(null);
    const conversationRef = ref<HTMLElement>();
    const scrollContainerRef = ref<HTMLElement>();
    const holder: { current?: Controller } = {};

    const Host = defineComponent({
      setup() {
        holder.current = useConversationScrollController({
          conversationRef,
          scrollContainerRef,
          messages: computed(() => [userMessage('user-1')]),
          initialRenderableContentKey: computed(() => initialRenderableContentKey.value),
          scrollEndThreshold: computed(() => 16),
          resetKey: computed(() => resetKey.value),
          virtualizer: {
            scrollToEnd,
            scrollToEndAndWait: async () => true,
            scrollToVisualTurn: async () => true,
            hasDecisionCardRow: id => id === 'dec_1',
            isDecisionCardVisible: () => visible,
            scrollToDecisionCard,
          },
        });
        return () => h('div', { ref: conversationRef });
      },
    });
    const hostEl = document.createElement('div');
    document.body.appendChild(hostEl);
    const app = createApp(Host);
    app.mount(hostEl);
    mountedApps.push(app);
    await nextTick();

    // 内容就绪后立刻进入决策卡定位，排队中的初始 scrollToEnd 不得再覆盖。
    initialRenderableContentKey.value = 'conv-1:row-last';
    await nextTick();
    await expect(holder.current!.scrollToDecisionCard('dec_1')).resolves.toBe('scrolled');
    await nextTick();
    expect(scrollToEnd).not.toHaveBeenCalled();
    expect(scrollToDecisionCard).toHaveBeenCalledWith('dec_1', undefined);
    expect(holder.current!.mode.value).toBe('free');

    // 卡已在可视区内时不再调用虚拟器滚动。
    visible = true;
    await expect(holder.current!.scrollToDecisionCard('dec_1')).resolves.toBe('already-visible');
    expect(scrollToDecisionCard).toHaveBeenCalledTimes(1);
    await expect(holder.current!.scrollToDecisionCard('dec_missing')).resolves.toBe('not-found');
  });
});

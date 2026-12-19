// @vitest-environment jsdom

import {
  computed,
  createApp,
  defineComponent,
  h,
  nextTick,
  ref,
  shallowRef,
  type App,
} from 'vue';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BaseMessage } from '../../../types';
import type { ConversationScrollMode } from '../functions/scrollPositionController';
import type { ConversationVisualRow } from '../../messageCanvas';
import { ConversationVisualTurnIdSchema } from '@app/schemas';
import { createTestAnswerMessage } from '../../../testing/functions/createConversationTestMessage';
import {
  shouldAdjustConversationScrollOnItemSizeChange,
  useConversationPrependRenderTransaction,
  useTanstackConversationVirtualizer,
} from './useTanstackConversationVirtualizer';

type Adapter = ReturnType<typeof useTanstackConversationVirtualizer>;

function createVisualRow(
  key: string,
  estimatedHeight: number,
  isTurnStart = true,
): ConversationVisualRow {
  const payload: BaseMessage = createTestAnswerMessage({ id: key, content: key, timestamp: 0 });
  return {
    key,
    kind: 'message',
    estimatedHeight,
    visualTurnId: ConversationVisualTurnIdSchema.parse(`visual_turn_${key}`),
    turnContext: {
      id: ConversationVisualTurnIdSchema.parse(`visual_turn_${key}`),
      userMessageId: null,
      sourceMessageIds: [key],
    },
    isTurnStart,
    isTurnEnd: true,
    role: payload.role,
    bounded: false,
    payload,
  };
}

function createScrollElement(height: number, initialScrollTop = 0, initialScrollHeight = 10_000) {
  const element = document.createElement('div');
  let scrollHeight = initialScrollHeight;
  Object.defineProperty(element, 'offsetHeight', { configurable: true, value: height });
  Object.defineProperty(element, 'offsetWidth', { configurable: true, value: 640 });
  Object.defineProperty(element, 'clientHeight', { configurable: true, value: height });
  Object.defineProperty(element, 'scrollHeight', {
    configurable: true,
    get: () => scrollHeight,
  });
  element.scrollTop = initialScrollTop;
  const scrollTo = vi.fn((options: ScrollToOptions | number, y?: number) => {
    const requested = typeof options === 'number' ? y ?? 0 : options.top ?? element.scrollTop;
    // 与浏览器一致：目标钳在可滚动范围内，位置没变就不发滚动事件。
    const next = Math.min(Math.max(requested, 0), Math.max(scrollHeight - height, 0));
    if (next === element.scrollTop) return;
    element.scrollTop = next;
    element.dispatchEvent(new Event('scroll'));
  });
  Object.defineProperty(element, 'scrollTo', { configurable: true, value: scrollTo });
  document.body.appendChild(element);
  return {
    element,
    scrollTo,
    setScrollHeight: (heightPx: number) => { scrollHeight = heightPx; },
  };
}

async function flushEstimateInvalidation(): Promise<void> {
  await nextTick();
  await nextTick();
  await nextTick();
}

describe('useTanstackConversationVirtualizer', () => {
  let app: App<Element> | null = null;

  afterEach(() => {
    app?.unmount();
    app = null;
    vi.restoreAllMocks();
    vi.useRealTimers();
    document.body.innerHTML = '';
  });

  function mountAdapter(options: {
    items: ConversationVisualRow[];
    scrollTop?: number;
    scrollMargin?: number;
    scrollMode?: ConversationScrollMode;
    isStreaming?: boolean;
    scrollHeight?: number;
    viewportHeight?: number;
  }) {
    const items = shallowRef(options.items);
    const scrollMode = ref<ConversationScrollMode>(options.scrollMode ?? 'anchored');
    const estimationWidthPx = ref(720);
    const { element, scrollTo, setScrollHeight } = createScrollElement(
      options.viewportHeight ?? 120,
      options.scrollTop ?? 0,
      options.scrollHeight,
    );
    const scrollElement = ref<HTMLElement | null>(element);
    const adapterHolder: { value: Adapter | null } = { value: null };

    const Host = defineComponent({
      setup() {
        adapterHolder.value = useTanstackConversationVirtualizer({
          items: computed(() => items.value),
          enabled: computed(() => true),
          isStreaming: computed(() => options.isStreaming ?? false),
          scrollMode: computed(() => scrollMode.value),
          scrollElement,
          scrollMargin: computed(() => options.scrollMargin ?? 0),
          scrollEndThreshold: computed(() => 16),
          estimationWidthPx,
        });
        return () => h('div');
      },
    });

    const mountPoint = document.createElement('div');
    document.body.appendChild(mountPoint);
    app = createApp(Host);
    // 选项同步发生在 watcher 回调里；收集组件内异常，断言它们而不是依赖未处理 rejection。
    const errors: unknown[] = [];
    app.config.errorHandler = error => { errors.push(error); };
    app.mount(mountPoint);
    const adapter = adapterHolder.value;
    if (!adapter) throw new Error('TanStack conversation adapter was not mounted');
    return {
      adapter,
      errors,
      items,
      scrollMode,
      estimationWidthPx,
      element,
      scrollTo,
      setScrollHeight,
    };
  }

  it('projects visible items, paddings and total height from TanStack measurements', async () => {
    const fixture = mountAdapter({
      items: Array.from({ length: 24 }, (_, index) => createVisualRow(`row-${index}`, 100)),
      scrollMargin: 12,
    });
    await nextTick();

    expect(fixture.adapter.totalHeight.value).toBe(2400);
    expect(fixture.adapter.scrollOffset.value).toBe(0);
    expect(fixture.adapter.viewportHeight.value).toBe(120);
    expect(fixture.adapter.visibleItems.value[0]?.item.key).toBe('row-0');
    expect(fixture.adapter.paddingTop.value).toBe(0);
    expect(fixture.adapter.paddingBottom.value).toBeGreaterThan(0);
  });

  it('publishes live viewport metrics for history pagination decisions', async () => {
    const fixture = mountAdapter({
      items: Array.from({ length: 24 }, (_, index) => createVisualRow(`row-${index}`, 100)),
    });
    await nextTick();

    fixture.element.scrollTop = 180;
    fixture.element.dispatchEvent(new Event('scroll'));
    await nextTick();

    expect(fixture.adapter.scrollOffset.value).toBe(180);
    expect(fixture.adapter.viewportHeight.value).toBe(120);
  });

  it('keeps the viewport covered when layout clamps the offset before scrolling ends', async () => {
    vi.useFakeTimers();
    const fixture = mountAdapter({
      items: Array.from({ length: 80 }, (_, index) => createVisualRow(`row-${index}`, 100)),
      viewportHeight: 600,
      scrollHeight: 8_000,
    });
    await nextTick();

    fixture.element.scrollTop = 7_400;
    fixture.element.dispatchEvent(new Event('scroll'));
    await nextTick();

    // 初次测高缩短画布后，浏览器会钳位位置；scrollend 必须读取此刻的 DOM，
    // 不能在 150ms 后把最后一次 scroll 事件捕获的旧 offset 写回虚拟范围。
    fixture.setScrollHeight(7_100);
    fixture.element.scrollTop = 6_500;
    fixture.element.dispatchEvent(new Event('scrollend'));
    await vi.advanceTimersByTimeAsync(200);
    await nextTick();

    expect(fixture.adapter.scrollOffset.value).toBe(6_500);
    const visible = fixture.adapter.visibleItems.value;
    expect(visible[0]?.virtualItem.start).toBeLessThanOrEqual(6_500);
    expect(visible[visible.length - 1]?.virtualItem.end).toBeGreaterThanOrEqual(7_100);
  });

  it('keeps every row mounted when a conversation that fits the viewport measures shorter than estimated', async () => {
    const fixture = mountAdapter({
      items: Array.from({ length: 14 }, (_, index) => createVisualRow(`step-${index}`, 115)),
      viewportHeight: 964,
      scrollHeight: 964,
      scrollMode: 'follow-bottom',
    });
    await nextTick();

    for (let index = 0; index < 14; index += 1) {
      const row = document.createElement('div');
      row.dataset.index = String(index);
      Object.defineProperty(row, 'offsetHeight', { configurable: true, value: 48 });
      fixture.element.appendChild(row);
      fixture.adapter.measureElement(row);
    }
    await flushEstimateInvalidation();

    // 滚动区只能停在 0，内部位置若被高度差推成负数，中间和末尾的行就不再挂载，也没有滚动事件来纠正。
    expect(fixture.adapter.totalHeight.value).toBe(14 * 48);
    expect(fixture.adapter.scrollOffset.value).toBe(0);
    expect(fixture.adapter.visibleItems.value).toHaveLength(14);
  });

  it('invalidates unmeasured estimates after the settled content width changes', async () => {
    const fixture = mountAdapter({
      items: Array.from({ length: 20 }, (_, index) => createVisualRow(`row-${index}`, 100)),
    });
    await nextTick();
    expect(fixture.adapter.totalHeight.value).toBe(2_000);

    fixture.items.value = fixture.items.value.map(item => ({
      ...item,
      estimatedHeight: 60,
    }));
    fixture.estimationWidthPx.value = 480;
    await flushEstimateInvalidation();

    expect(fixture.adapter.totalHeight.value).toBe(1_200);
  });

  it('preserves the same anchored row offset across repeated width round trips', async () => {
    const fixture = mountAdapter({
      items: Array.from({ length: 20 }, (_, index) => createVisualRow(`row-${index}`, 100)),
      scrollTop: 850,
      scrollHeight: 2_000,
      scrollMode: 'anchored',
    });
    await nextTick();

    for (let round = 0; round < 3; round += 1) {
      fixture.items.value = fixture.items.value.map(item => ({ ...item, estimatedHeight: 120 }));
      fixture.setScrollHeight(2_400);
      fixture.estimationWidthPx.value = 480;
      await flushEstimateInvalidation();
      expect(fixture.element.scrollTop).toBe(1_010);

      fixture.items.value = fixture.items.value.map(item => ({ ...item, estimatedHeight: 100 }));
      fixture.setScrollHeight(2_000);
      fixture.estimationWidthPx.value = 720;
      await flushEstimateInvalidation();
      expect(fixture.element.scrollTop).toBe(850);
    }
  });

  it('keeps the row being read in place when visible rows above it collapse near the list end', async () => {
    const fixture = mountAdapter({
      items: Array.from({ length: 20 }, (_, index) => createVisualRow(`row-${index}`, 100)),
      viewportHeight: 600,
      scrollTop: 1_300,
      scrollHeight: 2_000,
      scrollMode: 'anchored',
    });
    await nextTick();

    // 视口里 row-14..16 收进折叠行；正在读的 row-17 原本在视口顶下方 400px。
    // 列表尾部剩余高度不够时，“行顶对齐视口顶”的偏移会被钳到最大滚动量，不能拿它当行起点。
    const removed = new Set(['row-14', 'row-15', 'row-16']);
    fixture.items.value = fixture.items.value.filter(item => !removed.has(item.key));
    fixture.setScrollHeight(1_700);
    await flushEstimateInvalidation();

    expect(fixture.element.scrollTop).toBe(1_000);
  });

  it('syncs to the shorter list when the user collapses a long process while the list end is off screen', async () => {
    const head = Array.from({ length: 5 }, (_, index) => createVisualRow(`row-${index}`, 100));
    const answer = createVisualRow('final-answer', 100);
    const summary = createVisualRow('process-summary', 40, false);
    const collapsed = [...head, summary, answer];
    const expanded = [
      ...head,
      summary,
      ...Array.from({ length: 74 }, (_, index) => createVisualRow(`step-${index}`, 100, false)),
      answer,
    ];
    const fixture = mountAdapter({ items: collapsed, viewportHeight: 600, scrollHeight: 640, scrollMode: 'anchored' });
    await nextTick();

    // 用户停在开头展开一段 74 步的过程，再原地点“收起”。展开后末行远在视口下方、从未渲染。
    // virtual-core 同步收起后的选项时，要按旧行数向旧选项要旧末行的 key；该 key 是此刻才算的，
    // 必须仍来自展开时的行数组，否则按新数组取第 80 行越界，选项同步中断、列表停在旧几何上。
    fixture.items.value = expanded;
    fixture.setScrollHeight(8_040);
    await flushEstimateInvalidation();
    fixture.items.value = collapsed;
    fixture.setScrollHeight(640);
    await flushEstimateInvalidation();

    expect(fixture.errors).toEqual([]);
    expect(fixture.adapter.totalHeight.value).toBe(640);
    expect(fixture.adapter.visibleItems.value.map(visible => visible.item.key)).toEqual(collapsed.map(item => item.key));
  });

  it('stays at the end when a decision card row arrives inside an earlier turn after opening', async () => {
    const rows = Array.from({ length: 40 }, (_, index) => createVisualRow(`row-${index}`, 100));
    const fixture = mountAdapter({ items: rows, viewportHeight: 600, scrollHeight: 4_000, scrollMode: 'follow-bottom' });
    await nextTick();
    fixture.adapter.scrollToEnd();
    await nextTick();
    expect(fixture.element.scrollTop).toBe(3_400);

    fixture.setScrollHeight(4_300);
    fixture.items.value = [...rows.slice(0, 30), createVisualRow('decision-cards', 300, false), ...rows.slice(30)];
    await flushEstimateInvalidation();
    expect(fixture.element.scrollTop).toBe(3_700);

    // 用户已经往上翻去看别处时，后到的卡不能把他拉回末尾。
    fixture.scrollMode.value = 'anchored';
    fixture.element.scrollTop = 1_000;
    fixture.element.dispatchEvent(new Event('scroll'));
    fixture.setScrollHeight(4_600);
    fixture.items.value = [...fixture.items.value.slice(0, 35), createVisualRow('decision-cards-2', 300, false), ...fixture.items.value.slice(35)];
    await flushEstimateInvalidation();
    expect(fixture.element.scrollTop).toBe(1_000);
  });

  it('keeps follow-bottom pinned across repeated width round trips', async () => {
    const fixture = mountAdapter({
      items: Array.from({ length: 20 }, (_, index) => createVisualRow(`row-${index}`, 100)),
      scrollTop: 1_880,
      scrollHeight: 2_000,
      scrollMode: 'follow-bottom',
    });
    await nextTick();

    for (let round = 0; round < 3; round += 1) {
      fixture.items.value = fixture.items.value.map(item => ({ ...item, estimatedHeight: 120 }));
      fixture.setScrollHeight(2_400);
      fixture.estimationWidthPx.value = 480;
      await flushEstimateInvalidation();
      expect(fixture.element.scrollTop).toBe(2_280);

      fixture.items.value = fixture.items.value.map(item => ({ ...item, estimatedHeight: 100 }));
      fixture.setScrollHeight(2_000);
      fixture.estimationWidthPx.value = 720;
      await flushEstimateInvalidation();
      expect(fixture.element.scrollTop).toBe(1_880);
    }
  });

  it('publishes turn timeline positions and scrolls to the turn index', async () => {
    const fixture = mountAdapter({
      items: [createVisualRow('a', 100), createVisualRow('b', 140, false)],
      scrollMargin: 12,
    });
    await nextTick();

    expect(fixture.adapter.timelinePositions.value).toEqual([
      { visualTurnId: 'visual_turn_a', startsUserTurn: false, top: 12, height: 100, measured: false },
    ]);
    await expect(fixture.adapter.scrollToVisualTurn(
      ConversationVisualTurnIdSchema.parse('visual_turn_a'),
    )).resolves.toBe(true);
    expect(fixture.scrollTo).toHaveBeenCalled();
  });

  it('scrolls to an off-screen decision card with top breathing room, refines multi-card offset, and skips already-visible cards', async () => {
    const visualTurnId = ConversationVisualTurnIdSchema.parse('visual_turn_row-10');
    const makeDecisionCard = (id: string) => ({
      id,
      conversation_id: 'conv-1',
      project_id: 'proj-1',
      run_id: 'run-10',
      created_at: 1,
      status: 'open' as const,
      responsible: 'user' as const,
      replaced_by: null,
      forward: null,
      answer: null,
      material_states: [],
      materials_revision: 'initial',
      proposal: {
        title: `选择方案 ${id}`,
        change: '调整布局',
        approach: null,
        reason: '对比效果',
        options: [
          { id: 'a', label: 'A', detail: null },
          { id: 'b', label: 'B', detail: null },
        ],
        recommended_option_id: 'a',
        meanwhile: null,
        materials: [],
      },
    });
    const decisionRow: ConversationVisualRow = {
      key: 'decision-cards_run-10',
      kind: 'decision-cards',
      estimatedHeight: 400,
      visualTurnId,
      turnContext: { id: visualTurnId, userMessageId: null, sourceMessageIds: ['row-10'] },
      isTurnStart: false,
      isTurnEnd: true,
      bounded: false,
      cards: [makeDecisionCard('dec_first'), makeDecisionCard('dec_second')],
    };
    const items: ConversationVisualRow[] = [
      ...Array.from({ length: 10 }, (_, index) => createVisualRow(`row-${index}`, 100)),
      decisionRow,
      ...Array.from({ length: 10 }, (_, index) => createVisualRow(`row-after-${index}`, 100)),
    ];
    const fixture = mountAdapter({
      items,
      viewportHeight: 400,
      scrollTop: 1_900,
      scrollHeight: 2_400,
      scrollMode: 'free',
    });
    await nextTick();

    const makeRect = (top: number, height: number): DOMRect => ({
      x: 0, y: top, top, bottom: top + height, left: 0, right: 640, width: 640, height, toJSON: () => ({}),
    });
    vi.spyOn(fixture.element, 'getBoundingClientRect').mockImplementation(() => makeRect(0, 400));

    // 行最初在视口外未挂载；先走逐帧校验滚到行顶留白位（rowStart=1000 -> 984），随后再按卡片实测顶边修正。
    const secondCardEl = document.createElement('article');
    secondCardEl.dataset.decisionId = 'dec_second';
    // 同一行内第二张卡位于 rowStart + 220 = 1220，高 180px。
    vi.spyOn(secondCardEl, 'getBoundingClientRect').mockImplementation(() => (
      makeRect(1_220 - fixture.element.scrollTop, 180)
    ));
    fixture.scrollTo.mockImplementation((options: ScrollToOptions | number, y?: number) => {
      fixture.element.scrollTop = typeof options === 'number' ? (y ?? 0) : (options.top ?? fixture.element.scrollTop);
      if (fixture.element.scrollTop <= 1_300 && !secondCardEl.isConnected) {
        fixture.element.appendChild(secondCardEl);
      }
      fixture.element.dispatchEvent(new Event('scroll'));
    });

    await expect(fixture.adapter.scrollToDecisionCard('dec_second')).resolves.toBe(true);
    // 第二张卡实测顶边在 1220，顶部留 16px 间距后落在 1204。
    expect(fixture.element.scrollTop).toBe(1_204);

    // 卡片已完整落在 [16, 196] ⊂ [0, 400] 内，再次定位不触发滚动。
    fixture.scrollTo.mockClear();
    await expect(fixture.adapter.scrollToDecisionCard('dec_second')).resolves.toBe(true);
    expect(fixture.scrollTo).not.toHaveBeenCalled();

    // 不存在的卡片直接返回 false。
    await expect(fixture.adapter.scrollToDecisionCard('dec_missing')).resolves.toBe(false);
  });

  it('keeps timeline navigation bound to the turn key when head insertion moves its index', async () => {
    const fixture = mountAdapter({
      items: [
        createVisualRow('a', 100),
        createVisualRow('b', 100),
        createVisualRow('target', 100),
        createVisualRow('d', 100),
      ],
    });
    await nextTick();

    const navigation = fixture.adapter.scrollToVisualTurn(
      ConversationVisualTurnIdSchema.parse('visual_turn_target'),
    );
    fixture.items.value = [
      createVisualRow('before-a', 100),
      createVisualRow('before-b', 100),
      ...fixture.items.value,
    ];
    await nextTick();

    await expect(navigation).resolves.toBe(true);
    const target = fixture.adapter.timelinePositions.value.find(
      position => position.visualTurnId === 'visual_turn_target',
    );
    expect(target).toBeDefined();
    expect(Math.abs(fixture.element.scrollTop - (target?.top ?? 0))).toBeLessThan(1);
  });

  it('adjusts only fully-above rows', () => {
    expect(shouldAdjustConversationScrollOnItemSizeChange({ end: 120 }, 150)).toBe(true);
    expect(shouldAdjustConversationScrollOnItemSizeChange({ end: 150 }, 150)).toBe(true);
    expect(shouldAdjustConversationScrollOnItemSizeChange({ end: 180 }, 150)).toBe(false);
  });

  it('keeps a stable-head prepend transaction open until its post-render scroll is applied', () => {
    const items = shallowRef([createVisualRow('c', 100), createVisualRow('d', 100)]);
    const holder: {
      transaction: ReturnType<typeof useConversationPrependRenderTransaction> | null;
    } = { transaction: null };
    const Host = defineComponent({
      setup() {
        holder.transaction = useConversationPrependRenderTransaction(items, item => item.key);
        return () => h('div');
      },
    });
    const mountPoint = document.createElement('div');
    document.body.appendChild(mountPoint);
    app = createApp(Host);
    app.mount(mountPoint);

    items.value = [createVisualRow('a', 100), createVisualRow('b', 100), ...items.value];
    expect(holder.transaction?.active.value).toBe(true);
    expect(holder.transaction?.revision.value).toBe(1);

    holder.transaction?.complete();
    expect(holder.transaction?.active.value).toBe(false);
  });
});

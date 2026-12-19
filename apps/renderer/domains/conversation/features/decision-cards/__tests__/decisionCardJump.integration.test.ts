// @vitest-environment jsdom

import { createPinia, setActivePinia, type Pinia } from 'pinia';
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
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { conversationVisualTurnIdFromUserMessageId } from '@app/schemas';
import type { DecisionCard as DecisionCardFact } from '@app/schemas/conversation-decisions';
import type { BaseMessage } from '../../../types';
import type { ConversationContentPhase } from '../../../functions/conversationContentPhase';
import type { ConversationVisualRow } from '../../../ui/messageCanvas';
import {
  createTestAnswerMessage,
  createTestUserMessage,
} from '../../../testing/functions/createConversationTestMessage';
import { useConversationScrollController } from '../../../ui/conversationView/composables/useConversationScrollController';
import { useConversationWindowNavigation } from '../../../ui/conversationView/composables/useConversationWindowNavigation';
import { useTanstackConversationVirtualizer } from '../../../ui/conversationView/composables/useTanstackConversationVirtualizer';
import type { DecisionCardPort } from '../definitions/decisionCardPort';
import type { DecisionCardLocateResult } from '../definitions/decisionCardNavigation';
import {
  DECISION_CARD_SCROLL_TOP_OFFSET_PX,
  findDecisionCardRowIndex,
  isJumpableDecisionCard,
} from '../functions/decisionCardJump';
import { findDecisionCardElement } from '../orchestration/decisionCardElement';
import {
  clearDecisionCardJump,
  requestDecisionCardJump,
} from '../orchestration/requestDecisionCardJump';
import { useDecisionCardJump } from '../orchestration/useDecisionCardJump';
import { useDecisionCardRows } from '../orchestration/useDecisionCardRows';
import { registerDecisionCardPort } from '../registry/decisionCardPort';
import { useDecisionCardStore } from '../store/decisionCardStore';
import ConversationDecisionCards from '../ui/ConversationDecisionCards.vue';

const ROW_HEIGHT = 120;
const CARD_ROW_HEIGHT = 360;
const VIEWPORT_HEIGHT = 600;
const FOOTER_HEIGHT = 120;

function makeCard(patch: Partial<DecisionCardFact> = {}): DecisionCardFact {
  return {
    id: 'dec_mid',
    conversation_id: 'conv-long',
    project_id: 'proj-1',
    run_id: 'run-10',
    created_at: 10,
    status: 'open',
    responsible: 'user',
    replaced_by: null,
    forward: null,
    answer: null,
    material_states: [],
    proposal: {
      title: '确认数据导出方案',
      change: '导出前先筛选列',
      approach: null,
      reason: '减少冗余字段',
      options: [
        { id: 'keep', label: '保留全部列', detail: null },
        { id: 'filter', label: '只导出当前列', detail: '更简洁' },
      ],
      recommended_option_id: 'filter',
      meanwhile: null,
      materials: [],
    },
    ...patch,
  };
}

function buildConversationRows(turnCount: number): {
  readonly messages: BaseMessage[];
  readonly rows: ConversationVisualRow[];
} {
  const messages: BaseMessage[] = [];
  const rows: ConversationVisualRow[] = [];
  for (let turn = 1; turn <= turnCount; turn += 1) {
    const runId = `run-${turn}`;
    const userId = `user-${turn}`;
    const answerId = `answer-${turn}`;
    const user = createTestUserMessage({ id: userId, content: `问题 ${turn}`, timestamp: turn * 2, metadata: { run_id: runId } });
    const answer = createTestAnswerMessage({ id: answerId, content: `回答 ${turn}`, timestamp: turn * 2 + 1, metadata: { run_id: runId } });
    const visualTurnId = conversationVisualTurnIdFromUserMessageId(userId);
    const turnContext = { id: visualTurnId, userMessageId: userId, sourceMessageIds: [userId, answerId] };
    messages.push(user, answer);
    rows.push(
      {
        key: userId,
        kind: 'message',
        estimatedHeight: ROW_HEIGHT,
        visualTurnId,
        turnContext,
        isTurnStart: true,
        isTurnEnd: false,
        role: 'user',
        bounded: false,
        payload: user,
      },
      {
        key: answerId,
        kind: 'message',
        estimatedHeight: ROW_HEIGHT,
        visualTurnId,
        turnContext,
        isTurnStart: false,
        isTurnEnd: true,
        role: 'assistant',
        bounded: false,
        payload: answer,
      },
    );
  }
  return { messages, rows };
}

function createRect(top: number, height: number): DOMRect {
  return {
    x: 0,
    y: top,
    top,
    bottom: top + height,
    left: 0,
    right: 640,
    width: 640,
    height,
    toJSON: () => ({}),
  };
}

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function flushUi(rounds = 6): Promise<void> {
  for (let i = 0; i < rounds; i += 1) {
    await Promise.resolve();
    await nextTick();
  }
}

async function waitForJumpSettled(store: ReturnType<typeof useDecisionCardStore>): Promise<void> {
  for (let i = 0; i < 40; i += 1) {
    await new Promise(resolve => window.setTimeout(resolve, 10));
    await flushUi(3);
    if (store.pendingJump === null) return;
  }
}

describe('对话内决策卡定位业务流程', () => {
  const mountedApps: App[] = [];
  let pinia: Pinia;
  let listCardsImpl: (conversationId: string) => Promise<readonly DecisionCardFact[]>;
  let notifyCardsChanged: () => void;

  beforeEach(() => {
    pinia = createPinia();
    setActivePinia(pinia);
    listCardsImpl = async () => [];
    notifyCardsChanged = () => undefined;
    const port: DecisionCardPort = {
      list: conversationId => listCardsImpl(conversationId),
      answer: async () => { throw new Error('unused'); },
      loadImage: async () => null,
      watch(onChange) {
        notifyCardsChanged = onChange;
        return () => undefined;
      },
      canPreviewDocument: () => false,
      documentPreview: defineComponent({ setup: () => () => null }),
      openDocument: async () => undefined,
    };
    registerDecisionCardPort(port);
  });

  afterEach(() => {
    clearDecisionCardJump();
    mountedApps.splice(0).forEach(app => app.unmount());
    document.body.innerHTML = '';
    vi.restoreAllMocks();
  });

  async function mountConversationHarness(options: {
    readonly conversationId?: string;
    readonly turnCount?: number;
    readonly initialPhase?: ConversationContentPhase;
    readonly initialSubrunDetail?: boolean;
  } = {}) {
    const conversationId = ref(options.conversationId ?? 'conv-long');
    const contentPhase = ref<ConversationContentPhase>(options.initialPhase ?? 'ready');
    const hasSubrunDetail = ref(options.initialSubrunDetail ?? false);
    const base = buildConversationRows(options.turnCount ?? 25);
    const messages = shallowRef<BaseMessage[]>(base.messages);
    const baseRows = shallowRef<ConversationVisualRow[]>(base.rows);

    const scrollViewportRef = ref<HTMLElement | null>(null);
    const conversationRootRef = ref<HTMLElement | undefined>(undefined);
    const footerRef = ref<HTMLElement | null>(null);
    const composerRef = ref<HTMLTextAreaElement | null>(null);

    const scrollToSpy = vi.fn();
    let currentScrollTop = 0;
    let readTotalHeight = () => 0;
    let visibleItemsRef: ReturnType<typeof useTanstackConversationVirtualizer>['visibleItems'];
    let scrollControllerRef: ReturnType<typeof useConversationScrollController>;
    let windowNavigationRef: ReturnType<typeof useConversationWindowNavigation>;
    let displayRowsRef: ReturnType<typeof useDecisionCardRows>['rows'];

    const Host = defineComponent({
      setup() {
        const decisionCards = useDecisionCardRows({
          conversationId: () => conversationId.value,
          rows: baseRows,
        });
        displayRowsRef = decisionCards.rows;
        windowNavigationRef = useConversationWindowNavigation();

        const scrollController = useConversationScrollController({
          conversationRef: conversationRootRef,
          scrollContainerRef: scrollViewportRef,
          messages: computed(() => messages.value),
          initialRenderableContentKey: computed(() => {
            if (contentPhase.value !== 'ready') return null;
            const last = baseRows.value[baseRows.value.length - 1];
            return last ? `${conversationId.value}:${last.key}` : null;
          }),
          scrollEndThreshold: computed(() => FOOTER_HEIGHT + 1),
          resetKey: computed(() => conversationId.value),
          virtualizer: {
            scrollToEnd: () => virtualizer.scrollToEnd(),
            scrollToEndAndWait: signal => virtualizer.scrollToEndAndWait(signal),
            scrollToVisualTurn: (visualTurnId, signal) => virtualizer.scrollToVisualTurn(visualTurnId, signal),
            hasDecisionCardRow: id => virtualizer.hasDecisionCardRow(id),
            isDecisionCardVisible: id => virtualizer.isDecisionCardVisible(id),
            scrollToDecisionCard: (id, signal) => virtualizer.scrollToDecisionCard(id, signal),
          },
        });
        scrollControllerRef = scrollController;

        const virtualizer = useTanstackConversationVirtualizer({
          items: decisionCards.rows,
          enabled: computed(() => true),
          isStreaming: computed(() => false),
          scrollMode: scrollController.mode,
          scrollElement: scrollViewportRef,
          scrollMargin: computed(() => 0),
          scrollEndThreshold: computed(() => FOOTER_HEIGHT + 1),
          estimationWidthPx: ref(720),
        });
        readTotalHeight = () => virtualizer.totalHeight.value;
        visibleItemsRef = virtualizer.visibleItems;

        const locateCard = async (
          decisionCardId: string,
          signal: AbortSignal,
        ): Promise<DecisionCardLocateResult> => {
          const cards = await decisionCards.ensureCardsForJump(decisionCardId, signal);
          if (signal.aborted) return 'aborted';
          const target = cards.find(item => item.id === decisionCardId);
          if (!target || !isJumpableDecisionCard(target)) return 'ineligible';
          await nextTick();
          if (signal.aborted) return 'aborted';
          if (findDecisionCardRowIndex(decisionCards.rows.value, decisionCardId) < 0) {
            return 'not-in-window';
          }
          return scrollController.scrollToDecisionCard(decisionCardId, signal);
        };

        useDecisionCardJump({
          isActive: () => true,
          conversationId: () => conversationId.value,
          contentPhase: () => contentPhase.value,
          isViewLoadFailed: () => false,
          hasSubrunDetail: () => hasSubrunDetail.value,
          closeSubrunDetail: () => { hasSubrunDetail.value = false; },
          canLocate: () => !hasSubrunDetail.value,
          runNavigation: navigate => windowNavigationRef.run(navigate),
          locateCard,
          readCardElement: decisionCardId => (
            scrollViewportRef.value ? findDecisionCardElement(scrollViewportRef.value, decisionCardId) : null
          ),
        });

        return () => h(
          'div',
          {
            ref: scrollViewportRef,
            class: 'conversation-host-viewport',
            'data-conversation-scroll-viewport': 'true',
          },
          [
            h('div', { ref: conversationRootRef, class: 'conversation-view' }, [
              !hasSubrunDetail.value
                ? h(
                  'div',
                  { class: 'messages-container' },
                  virtualizer.visibleItems.value.map(({ item, virtualItem }) => (
                    h(
                      'section',
                      {
                        key: item.key,
                        class: 'conversation-visual-row',
                        'data-row-start': String(virtualItem.start),
                        'data-row-size': String(virtualItem.size),
                      },
                      item.kind === 'decision-cards'
                        ? [h(ConversationDecisionCards, { cards: item.cards, conversationId: conversationId.value })]
                        : [h('p', item.key)],
                    )
                  )),
                )
                : h('div', { class: 'subrun-detail' }, 'subrun'),
            ]),
            h('div', { ref: footerRef, class: 'panel-footer' }, [
              h('textarea', { ref: composerRef, 'aria-label': '对话输入框' }),
            ]),
          ],
        );
      },
    });

    const mountPoint = document.createElement('div');
    document.body.appendChild(mountPoint);
    const app = createApp(Host);
    app.use(pinia);
    app.mount(mountPoint);
    mountedApps.push(app);

    const viewport = scrollViewportRef.value;
    const footer = footerRef.value;
    if (!viewport || !footer) throw new Error('harness did not mount');

    const computeScrollHeight = () => Math.max(readTotalHeight() + FOOTER_HEIGHT, VIEWPORT_HEIGHT);
    Object.defineProperties(viewport, {
      clientHeight: { configurable: true, get: () => VIEWPORT_HEIGHT },
      offsetHeight: { configurable: true, get: () => VIEWPORT_HEIGHT },
      offsetWidth: { configurable: true, get: () => 640 },
      scrollHeight: { configurable: true, get: computeScrollHeight },
      scrollTop: {
        configurable: true,
        get: () => currentScrollTop,
        set: (value: number) => {
          const max = Math.max(0, computeScrollHeight() - VIEWPORT_HEIGHT);
          currentScrollTop = Math.max(0, Math.min(value, max));
        },
      },
      scrollTo: {
        configurable: true,
        value: (optionsOrX: ScrollToOptions | number, y?: number) => {
          const next = typeof optionsOrX === 'number' ? (y ?? 0) : (optionsOrX.top ?? currentScrollTop);
          scrollToSpy(next);
          viewport.scrollTop = next;
          viewport.dispatchEvent(new Event('scroll'));
        },
      },
    });

    // 为滚动视口、底栏和挂载中的卡片提供随 scrollTop 联动的真实几何。
    vi.spyOn(viewport, 'getBoundingClientRect').mockImplementation(() => createRect(0, VIEWPORT_HEIGHT));
    vi.spyOn(footer, 'getBoundingClientRect').mockImplementation(() => (
      createRect(VIEWPORT_HEIGHT - FOOTER_HEIGHT, FOOTER_HEIGHT)
    ));
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      if (this === viewport) return createRect(0, VIEWPORT_HEIGHT);
      if (this === footer) return createRect(VIEWPORT_HEIGHT - FOOTER_HEIGHT, FOOTER_HEIGHT);
      if (this.dataset.decisionId) {
        const rowEl = this.closest<HTMLElement>('[data-row-start]');
        const start = Number(rowEl?.dataset.rowStart ?? 0);
        const cards = [...(rowEl?.querySelectorAll<HTMLElement>('[data-decision-id]') ?? [])];
        const cardIndex = cards.indexOf(this);
        // 与真实样式一致：行顶 12px 间距，多卡纵向排列。
        const cardTopInScroll = start + 12 + Math.max(0, cardIndex) * (CARD_ROW_HEIGHT + 12);
        return createRect(cardTopInScroll - currentScrollTop, CARD_ROW_HEIGHT);
      }
      return createRect(0, 0);
    });

    // 触发虚拟器读取真实视口尺寸与初始落底。
    viewport.dispatchEvent(new Event('scroll'));
    await flushUi(8);

    const store = useDecisionCardStore();
    return {
      store,
      viewport,
      composer: composerRef.value!,
      conversationId,
      contentPhase,
      hasSubrunDetail,
      messages,
      baseRows,
      scrollToSpy,
      readScrollTop: () => currentScrollTop,
      setManualScrollTop: (top: number) => {
        viewport.dispatchEvent(new WheelEvent('wheel'));
        viewport.scrollTop = top;
        viewport.dispatchEvent(new Event('scroll'));
      },
      readDisplayRows: () => displayRowsRef.value,
      readVisibleItems: () => visibleItemsRef.value,
      readScrollMode: () => scrollControllerRef.mode.value,
      appendNewTurn: () => {
        const nextTurn = baseRows.value.length / 2 + 1;
        const runId = `run-${nextTurn}`;
        const userId = `user-${nextTurn}`;
        const answerId = `answer-${nextTurn}`;
        const user = createTestUserMessage({ id: userId, content: `新问题 ${nextTurn}`, timestamp: nextTurn * 2, metadata: { run_id: runId } });
        const answer = createTestAnswerMessage({ id: answerId, content: `新回答 ${nextTurn}`, timestamp: nextTurn * 2 + 1, metadata: { run_id: runId } });
        const visualTurnId = conversationVisualTurnIdFromUserMessageId(userId);
        const turnContext = { id: visualTurnId, userMessageId: userId, sourceMessageIds: [userId, answerId] };
        messages.value = [...messages.value, user, answer];
        baseRows.value = [
          ...baseRows.value,
          {
            key: userId, kind: 'message', estimatedHeight: ROW_HEIGHT, visualTurnId, turnContext,
            isTurnStart: true, isTurnEnd: false, role: 'user', bounded: false, payload: user,
          },
          {
            key: answerId, kind: 'message', estimatedHeight: ROW_HEIGHT, visualTurnId, turnContext,
            isTurnStart: false, isTurnEnd: true, role: 'assistant', bounded: false, payload: answer,
          },
        ];
      },
    };
  }

  it('晚到的卡只定位一次，顶部留出正常间距并聚焦标题；之后用户滚动与新消息到来都不再拉回', async () => {
    const deferred = createDeferred<readonly DecisionCardFact[]>();
    listCardsImpl = () => deferred.promise;

    const harness = await mountConversationHarness({ turnCount: 25 });
    // 对话初始落在底部，中间第 10 轮的卡片尚未到达。
    const initialBottom = harness.readScrollTop();
    expect(initialBottom).toBeGreaterThan(2_000);

    requestDecisionCardJump('conv-long', 'dec_mid');
    await flushUi();
    // 卡片未到达前仍停在默认底部。
    expect(harness.readScrollTop()).toBe(initialBottom);
    expect(harness.store.pendingJump?.decisionCardId).toBe('dec_mid');

    // 卡片晚到。
    deferred.resolve([makeCard({ id: 'dec_mid', run_id: 'run-10' })]);
    await waitForJumpSettled(harness.store);

    expect(harness.store.pendingJump).toBeNull();
    const cardEl = findDecisionCardElement(harness.viewport, 'dec_mid');
    expect(cardEl).not.toBeNull();
    const cardRect = cardEl!.getBoundingClientRect();
    expect(Math.abs(cardRect.top - DECISION_CARD_SCROLL_TOP_OFFSET_PX)).toBeLessThanOrEqual(1);
    const heading = cardEl!.querySelector<HTMLElement>('.decision-card__title');
    expect(document.activeElement).toBe(heading);
    expect(harness.readScrollMode()).toBe('free');

    // 定位完成后用户自行滚动到更下方，随后新消息到达、卡片信号再次刷新，都不会被拉回卡片或拉到底部。
    const scrollCallsAfterJump = harness.scrollToSpy.mock.calls.length;
    harness.setManualScrollTop(3_200);
    await flushUi();
    expect(harness.readScrollTop()).toBe(3_200);

    harness.appendNewTurn();
    notifyCardsChanged();
    await flushUi(8);
    expect(harness.readScrollTop()).toBe(3_200);
    expect(harness.scrollToSpy).toHaveBeenCalledTimes(scrollCallsAfterJump);
  });

  it('卡片已在可视区内时不滚动；被底部输入栏遮住底边时会滚动露全', async () => {
    const midCard = makeCard({ id: 'dec_mid', run_id: 'run-10' });
    listCardsImpl = async () => [midCard];

    const harness = await mountConversationHarness({ turnCount: 25 });
    // 先手工滚到卡片完整可见的位置（第 10 轮在 ~2400px 处，卡片顶边落在可视区 40px 处，底边 400 < 480）。
    requestDecisionCardJump('conv-long', 'dec_mid');
    await waitForJumpSettled(harness.store);
    const landedScrollTop = harness.readScrollTop();

    // 往下轻挪 24px（卡片仍完整在 [40, 400] ⊂ [0, 480] 内），再点通知不应触发滚动。
    harness.setManualScrollTop(landedScrollTop - 24);
    await flushUi();
    const beforeScrollCalls = harness.scrollToSpy.mock.calls.length;
    const beforeScrollTop = harness.readScrollTop();

    requestDecisionCardJump('conv-long', 'dec_mid');
    await waitForJumpSettled(harness.store);

    expect(harness.readScrollTop()).toBe(beforeScrollTop);
    expect(harness.scrollToSpy).toHaveBeenCalledTimes(beforeScrollCalls);
    expect(harness.store.pendingJump).toBeNull();

    // 若用户向上滚得太多，导致卡片底边落到输入栏后面（cardTop = 260, cardBottom = 620 > 480），再点通知应滚动到位。
    harness.setManualScrollTop(beforeScrollTop - 220);
    await flushUi();
    requestDecisionCardJump('conv-long', 'dec_mid');
    await waitForJumpSettled(harness.store);

    const cardEl = findDecisionCardElement(harness.viewport, 'dec_mid')!;
    expect(Math.abs(cardEl.getBoundingClientRect().top - DECISION_CARD_SCROLL_TOP_OFFSET_PX)).toBeLessThanOrEqual(1);
  });

  it('对话已打开且正停在子运行详情时，再点通知会退出详情并定位到目标卡片', async () => {
    listCardsImpl = async () => [makeCard({ id: 'dec_mid', run_id: 'run-10' })];
    const harness = await mountConversationHarness({ turnCount: 25, initialSubrunDetail: true });
    expect(harness.hasSubrunDetail.value).toBe(true);

    requestDecisionCardJump('conv-long', 'dec_mid');
    await waitForJumpSettled(harness.store);

    expect(harness.hasSubrunDetail.value).toBe(false);
    const cardEl = findDecisionCardElement(harness.viewport, 'dec_mid');
    expect(cardEl).not.toBeNull();
    expect(Math.abs(cardEl!.getBoundingClientRect().top - DECISION_CARD_SCROLL_TOP_OFFSET_PX)).toBeLessThanOrEqual(1);
  });

  it('卡片已删除、已撤回、已替换或所属运行不在当前历史窗口时，停在默认位置、不报错且消费请求', async () => {
    listCardsImpl = async () => [
      makeCard({ id: 'dec_withdrawn', run_id: 'run-10', status: 'withdrawn' }),
      makeCard({ id: 'dec_replaced', run_id: 'run-10', status: 'replaced', replaced_by: 'dec_new' }),
      makeCard({ id: 'dec_outside', run_id: 'run-older-not-in-window', status: 'open' }),
    ];
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    const harness = await mountConversationHarness({ turnCount: 25 });
    const defaultBottom = harness.readScrollTop();
    const baselineCalls = harness.scrollToSpy.mock.calls.length;

    for (const cardId of ['dec_deleted', 'dec_withdrawn', 'dec_replaced', 'dec_outside']) {
      requestDecisionCardJump('conv-long', cardId);
      await waitForJumpSettled(harness.store);
      expect(harness.readScrollTop()).toBe(defaultBottom);
      expect(harness.scrollToSpy).toHaveBeenCalledTimes(baselineCalls);
      expect(harness.store.pendingJump).toBeNull();
    }
    expect(warnSpy).not.toHaveBeenCalled();
  });

  it('卡片晚到期间用户在输入框打字时不抢焦点；用户原本在输入框时主动点提示可以移焦点到卡片标题', async () => {
    const deferred = createDeferred<readonly DecisionCardFact[]>();
    listCardsImpl = () => deferred.promise;

    const harness = await mountConversationHarness({ turnCount: 25 });
    // 场景 1：先发起定位，等待晚到卡片期间用户点进底部输入框打字 -> 卡片到了只滚动、不抢焦点。
    requestDecisionCardJump('conv-long', 'dec_mid');
    await flushUi();
    harness.composer.focus();
    harness.composer.dispatchEvent(new Event('input', { bubbles: true }));

    deferred.resolve([makeCard({ id: 'dec_mid', run_id: 'run-10' })]);
    await waitForJumpSettled(harness.store);

    const cardEl = findDecisionCardElement(harness.viewport, 'dec_mid')!;
    expect(Math.abs(cardEl.getBoundingClientRect().top - DECISION_CARD_SCROLL_TOP_OFFSET_PX)).toBeLessThanOrEqual(1);
    expect(document.activeElement).toBe(harness.composer);

    // 场景 2：用户原本在底部输入框里，主动触发新的定位且之后未继续输入 -> 焦点移到卡片标题。
    requestDecisionCardJump('conv-long', 'dec_mid');
    await waitForJumpSettled(harness.store);
    expect(document.activeElement).toBe(cardEl.querySelector('.decision-card__title'));

    // 场景 3：用户正在目标卡片自己的补充说明里输入，再点通知不打断卡内输入焦点。
    const cardNote = cardEl.querySelector<HTMLTextAreaElement>('textarea');
    expect(cardNote).not.toBeNull();
    cardNote!.focus();
    requestDecisionCardJump('conv-long', 'dec_mid');
    await waitForJumpSettled(harness.store);
    expect(document.activeElement).toBe(cardNote);
  });

  it('对话已打开时通知先于刷新到达会补读一次并定位；已作答的卡仍可定位', async () => {
    let served: DecisionCardFact[] = [];
    const listSpy = vi.fn(async () => served);
    listCardsImpl = listSpy;

    const harness = await mountConversationHarness({ turnCount: 25 });
    expect(listSpy).toHaveBeenCalledTimes(1);

    // 新卡刚落库，通知比变更信号先到：补读一次后定位到卡片。
    served = [
      makeCard({
        id: 'dec_answered',
        run_id: 'run-8',
        status: 'answered',
        answer: {
          option_id: 'filter',
          note: null,
          answered_by: 'user',
          answered_at: 20,
          delivery: 'delivered',
        },
      }),
    ];
    requestDecisionCardJump('conv-long', 'dec_answered');
    await waitForJumpSettled(harness.store);

    expect(listSpy).toHaveBeenCalledTimes(2);
    const cardEl = findDecisionCardElement(harness.viewport, 'dec_answered');
    expect(cardEl).not.toBeNull();
    expect(Math.abs(cardEl!.getBoundingClientRect().top - DECISION_CARD_SCROLL_TOP_OFFSET_PX)).toBeLessThanOrEqual(1);
    expect(document.activeElement).toBe(cardEl!.querySelector('.decision-card__title'));

    // 用户滚离卡片后再次点击同一张卡的通知，仍能定位回去。
    harness.setManualScrollTop(0);
    await flushUi();
    requestDecisionCardJump('conv-long', 'dec_answered');
    await waitForJumpSettled(harness.store);
    expect(Math.abs(cardEl!.getBoundingClientRect().top - DECISION_CARD_SCROLL_TOP_OFFSET_PX)).toBeLessThanOrEqual(1);
  });
});

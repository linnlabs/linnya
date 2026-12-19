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
import {
  clearDecisionCardJump,
  DECISION_CARD_SCROLL_TOP_OFFSET_PX,
  findDecisionCardRowIndex,
  isJumpableDecisionCard,
  requestDecisionCardJump,
  useDecisionCardJump,
} from '../navigation';
import { findDecisionCardElement } from '../orchestration/decisionCardElement';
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
    materials_revision: 'initial',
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
        key: userId, kind: 'message', estimatedHeight: ROW_HEIGHT, visualTurnId, turnContext,
        isTurnStart: true, isTurnEnd: false, role: 'user', bounded: false, payload: user,
      },
      {
        key: answerId, kind: 'message', estimatedHeight: ROW_HEIGHT, visualTurnId, turnContext,
        isTurnStart: false, isTurnEnd: true, role: 'assistant', bounded: false, payload: answer,
      },
    );
  }
  return { messages, rows };
}

function createRect(top: number, height: number): DOMRect {
  return { x: 0, y: top, top, bottom: top + height, left: 0, right: 640, width: 640, height, toJSON: () => ({}) };
}

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => { resolve = res; });
  return { promise, resolve };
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
      read: async () => { throw new Error('unused'); },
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
    readonly turnCount?: number;
    readonly initialSubrunDetail?: boolean;
  } = {}) {
    const conversationId = ref('conv-long');
    const contentPhase = ref<ConversationContentPhase>('ready');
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
    let scrollControllerRef: ReturnType<typeof useConversationScrollController>;
    let windowNavigationRef: ReturnType<typeof useConversationWindowNavigation>;

    const Host = defineComponent({
      setup() {
        const decisionCards = useDecisionCardRows({
          conversationId: () => conversationId.value,
          rows: baseRows,
        });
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

        const locateCard = async (decisionCardId: string, signal: AbortSignal): Promise<boolean> => {
          const cards = await decisionCards.refreshForJump();
          if (signal.aborted) return false;
          const target = cards.find(item => item.id === decisionCardId);
          if (!target || !isJumpableDecisionCard(target)) return false;
          await nextTick();
          if (signal.aborted || findDecisionCardRowIndex(decisionCards.rows.value, decisionCardId) < 0) return false;
          return scrollController.scrollToDecisionCard(decisionCardId, signal);
        };

        useDecisionCardJump({
          isActive: () => true,
          conversationId: () => conversationId.value,
          contentPhase: () => contentPhase.value,
          hasSubrunDetail: () => hasSubrunDetail.value,
          closeSubrunDetail: () => { hasSubrunDetail.value = false; },
          getLocator: () => (hasSubrunDetail.value ? null : locateCard),
          runNavigation: navigate => windowNavigationRef.run(navigate),
          cancelNavigation: signal => windowNavigationRef.cancel(signal),
          containerElement: () => scrollViewportRef.value,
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

    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      if (this === viewport) return createRect(0, VIEWPORT_HEIGHT);
      if (this === footer) return createRect(VIEWPORT_HEIGHT - FOOTER_HEIGHT, FOOTER_HEIGHT);
      if (this.dataset.decisionId) {
        const rowEl = this.closest<HTMLElement>('[data-row-start]');
        const start = Number(rowEl?.dataset.rowStart ?? 0);
        const cards = [...(rowEl?.querySelectorAll<HTMLElement>('[data-decision-id]') ?? [])];
        const cardIndex = Math.max(0, cards.indexOf(this));
        const cardTopInScroll = start + 12 + cardIndex * (CARD_ROW_HEIGHT + 12);
        return createRect(cardTopInScroll - currentScrollTop, CARD_ROW_HEIGHT);
      }
      return createRect(0, 0);
    });

    viewport.dispatchEvent(new Event('scroll'));
    await flushUi(8);

    return {
      store: useDecisionCardStore(),
      viewport,
      composer: composerRef.value!,
      hasSubrunDetail,
      scrollToSpy,
      readScrollTop: () => currentScrollTop,
      readScrollMode: () => scrollControllerRef.mode.value,
      readWindowNavigating: () => windowNavigationRef.isNavigating.value,
      runWindowNavigation: (navigate: (signal: AbortSignal) => Promise<void>) =>
        windowNavigationRef.run(navigate),
      setManualScrollTop: (top: number) => {
        viewport.dispatchEvent(new WheelEvent('wheel'));
        viewport.scrollTop = top;
        viewport.dispatchEvent(new Event('scroll'));
      },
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
    const initialBottom = harness.readScrollTop();
    expect(initialBottom).toBeGreaterThan(2_000);

    requestDecisionCardJump('conv-long', 'dec_mid');
    await flushUi();
    expect(harness.readScrollTop()).toBe(initialBottom);
    expect(harness.store.pendingJump?.decisionCardId).toBe('dec_mid');

    deferred.resolve([makeCard({ id: 'dec_mid', run_id: 'run-10' })]);
    await waitForJumpSettled(harness.store);

    expect(harness.store.pendingJump).toBeNull();
    const cardEl = findDecisionCardElement(harness.viewport, 'dec_mid')!;
    expect(Math.abs(cardEl.getBoundingClientRect().top - DECISION_CARD_SCROLL_TOP_OFFSET_PX)).toBeLessThanOrEqual(1);
    expect(document.activeElement).toBe(cardEl.querySelector('.decision-card__title'));
    expect(harness.readScrollMode()).toBe('free');

    const scrollCallsAfterJump = harness.scrollToSpy.mock.calls.length;
    harness.setManualScrollTop(3_200);
    await flushUi();
    harness.appendNewTurn();
    notifyCardsChanged();
    await flushUi(8);
    expect(harness.readScrollTop()).toBe(3_200);
    expect(harness.scrollToSpy).toHaveBeenCalledTimes(scrollCallsAfterJump);
  });

  it('卡片已在可视区内时不滚动；被底部输入栏遮住底边时会滚动露全', async () => {
    listCardsImpl = async () => [makeCard({ id: 'dec_mid', run_id: 'run-10' })];
    const harness = await mountConversationHarness({ turnCount: 25 });

    requestDecisionCardJump('conv-long', 'dec_mid');
    await waitForJumpSettled(harness.store);
    const landedScrollTop = harness.readScrollTop();

    // 卡片仍完整落在 [40, 400] ⊂ [0, 480] 内，再点通知不滚动。
    harness.setManualScrollTop(landedScrollTop - 24);
    await flushUi();
    const beforeScrollCalls = harness.scrollToSpy.mock.calls.length;
    const beforeScrollTop = harness.readScrollTop();

    requestDecisionCardJump('conv-long', 'dec_mid');
    await waitForJumpSettled(harness.store);
    expect(harness.readScrollTop()).toBe(beforeScrollTop);
    expect(harness.scrollToSpy).toHaveBeenCalledTimes(beforeScrollCalls);

    // 底边落入底栏后面时重新滚动到顶部留白位。
    harness.setManualScrollTop(beforeScrollTop - 220);
    await flushUi();
    requestDecisionCardJump('conv-long', 'dec_mid');
    await waitForJumpSettled(harness.store);
    const cardEl = findDecisionCardElement(harness.viewport, 'dec_mid')!;
    expect(Math.abs(cardEl.getBoundingClientRect().top - DECISION_CARD_SCROLL_TOP_OFFSET_PX)).toBeLessThanOrEqual(1);
  });

  it('对话已打开时再点会重读列表并定位，停在子运行详情时会先退出详情', async () => {
    let served: DecisionCardFact[] = [];
    const listSpy = vi.fn(async () => served);
    listCardsImpl = listSpy;

    const harness = await mountConversationHarness({ turnCount: 25, initialSubrunDetail: true });
    expect(harness.hasSubrunDetail.value).toBe(true);
    expect(listSpy).toHaveBeenCalledTimes(1);

    served = [makeCard({
      id: 'dec_answered',
      run_id: 'run-8',
      status: 'answered',
      answer: { option_id: 'filter', note: null, answered_by: 'user', answered_at: 20, delivery: 'delivered' },
    })];
    requestDecisionCardJump('conv-long', 'dec_answered');
    await waitForJumpSettled(harness.store);

    expect(harness.hasSubrunDetail.value).toBe(false);
    expect(listSpy).toHaveBeenCalledTimes(2);
    const cardEl = findDecisionCardElement(harness.viewport, 'dec_answered')!;
    expect(Math.abs(cardEl.getBoundingClientRect().top - DECISION_CARD_SCROLL_TOP_OFFSET_PX)).toBeLessThanOrEqual(1);
    expect(document.activeElement).toBe(cardEl.querySelector('.decision-card__title'));

    // 滚离后再次点击同一张卡仍能重新定位。
    harness.setManualScrollTop(0);
    await flushUi();
    requestDecisionCardJump('conv-long', 'dec_answered');
    await waitForJumpSettled(harness.store);
    expect(Math.abs(cardEl.getBoundingClientRect().top - DECISION_CARD_SCROLL_TOP_OFFSET_PX)).toBeLessThanOrEqual(1);
  });

  it('卡片不存在、已撤回、已替换或所属运行不在当前历史窗口时，停在默认位置且不报错', async () => {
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

  it('用户后来点进另一个文字输入框时不抢焦点；原本在输入框内主动点提示会移焦到卡片标题', async () => {
    const deferred = createDeferred<readonly DecisionCardFact[]>();
    listCardsImpl = () => deferred.promise;

    const harness = await mountConversationHarness({ turnCount: 25 });
    requestDecisionCardJump('conv-long', 'dec_mid');
    await flushUi();
    harness.composer.focus();

    deferred.resolve([makeCard({ id: 'dec_mid', run_id: 'run-10' })]);
    await waitForJumpSettled(harness.store);

    const cardEl = findDecisionCardElement(harness.viewport, 'dec_mid')!;
    expect(Math.abs(cardEl.getBoundingClientRect().top - DECISION_CARD_SCROLL_TOP_OFFSET_PX)).toBeLessThanOrEqual(1);
    expect(document.activeElement).toBe(harness.composer);

    // 原本就在底部输入框内主动点击提示，焦点移到卡片标题。
    requestDecisionCardJump('conv-long', 'dec_mid');
    await waitForJumpSettled(harness.store);
    expect(document.activeElement).toBe(cardEl.querySelector('.decision-card__title'));

    // 焦点已在目标卡自己的输入框内时不打断。
    const cardNote = cardEl.querySelector<HTMLTextAreaElement>('textarea')!;
    cardNote.focus();
    requestDecisionCardJump('conv-long', 'dec_mid');
    await waitForJumpSettled(harness.store);
    expect(document.activeElement).toBe(cardNote);
  });

  it('清空定位请求会取消它发起的导航，放回列表后不再滚动和移焦，并立即释放锁', async () => {
    const deferred = createDeferred<readonly DecisionCardFact[]>();
    const cards = [makeCard({ id: 'dec_mid', run_id: 'run-10' })];
    let reads = 0;
    listCardsImpl = () => {
      reads += 1;
      return reads === 1 ? Promise.resolve(cards) : deferred.promise;
    };

    const harness = await mountConversationHarness({ turnCount: 25 });
    const initialScrollTop = harness.readScrollTop();
    const initialFocus = document.activeElement;

    requestDecisionCardJump('conv-long', 'dec_mid');
    await flushUi();
    expect(reads).toBe(2);
    expect(harness.readWindowNavigating()).toBe(true);

    clearDecisionCardJump();
    expect(harness.readWindowNavigating()).toBe(false);

    deferred.resolve(cards);
    await flushUi(8);
    expect(harness.store.pendingJump).toBeNull();
    expect(harness.readScrollTop()).toBe(initialScrollTop);
    expect(document.activeElement).toBe(initialFocus);
    expect(harness.readWindowNavigating()).toBe(false);
  });

  it('清空旧定位请求时，已经被时间轴或回到底部接管的新导航不受影响', async () => {
    const deferred = createDeferred<readonly DecisionCardFact[]>();
    const cards = [makeCard({ id: 'dec_mid', run_id: 'run-10' })];
    let reads = 0;
    listCardsImpl = () => {
      reads += 1;
      return reads === 1 ? Promise.resolve(cards) : deferred.promise;
    };

    const harness = await mountConversationHarness({ turnCount: 25 });
    requestDecisionCardJump('conv-long', 'dec_mid');
    await flushUi();
    expect(reads).toBe(2);

    const externalLanded = createDeferred<void>();
    let externalSignal: AbortSignal | undefined;
    const externalNavigation = harness.runWindowNavigation(async signal => {
      externalSignal = signal;
      await externalLanded.promise;
    });
    expect(externalSignal?.aborted).toBe(false);
    expect(harness.readWindowNavigating()).toBe(true);

    clearDecisionCardJump();
    await flushUi();
    expect(externalSignal?.aborted).toBe(false);
    expect(harness.readWindowNavigating()).toBe(true);

    deferred.resolve(cards);
    await flushUi(8);
    expect(externalSignal?.aborted).toBe(false);
    expect(harness.readWindowNavigating()).toBe(true);

    externalLanded.resolve();
    await externalNavigation;
    expect(harness.readWindowNavigating()).toBe(false);
  });
});

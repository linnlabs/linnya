import { createFrameLoop } from '@linnya/renderer-ui';
import {
  computed,
  nextTick,
  onUnmounted,
  ref,
  watch,
  type ComponentPublicInstance,
  type ComputedRef,
  type Ref,
} from 'vue';
import {
  defaultRangeExtractor,
  useVirtualizer,
  type Range,
  type Virtualizer,
  type VirtualItem,
} from '@tanstack/vue-virtual';
import { createVueVirtualizerScrollBridge } from '../../../shared/virtualization/vueVirtualizerScrollBridge';
import type { ConversationScrollMode } from '../functions/scrollPositionController';
import type { ConversationVisualRow } from '../../messageCanvas';
import type { ConversationVisualTurnId } from '@app/schemas';
import { resolveRemovalViewportAnchor, type ViewportRowGeometry } from '../functions/removalViewportAnchor';
import {
  DECISION_CARD_SCROLL_TOP_OFFSET_PX,
  findDecisionCardRowIndex,
  resolveMountedDecisionCardScroll,
} from '../../../features/decision-cards/navigation';

export interface TanstackConversationVisibleItem {
  readonly item: ConversationVisualRow;
  readonly index: number;
  readonly virtualItem: VirtualItem;
}

export interface TanstackConversationTimelinePosition {
  readonly visualTurnId: ConversationVisualTurnId;
  /** 这一轮由用户消息开启；时间轴只标这样的轮次。 */
  readonly startsUserTurn: boolean;
  readonly top: number;
  readonly height: number;
  readonly measured: boolean;
}

const PINNED_STREAMING_TAIL_COUNT = 3;
const TIMELINE_SCROLL_SETTLE_EPSILON_PX = 1;
const TIMELINE_SCROLL_STABLE_FRAME_COUNT = 2;
const TIMELINE_SCROLL_TIMEOUT_MS = 5_000;

interface ConversationEstimateInvalidationAnchor {
  readonly rowKey: string;
  readonly offsetFromRowStartPx: number;
}

function createTimelineScrollAbortError(): Error {
  const error = new Error('timeline scroll cancelled');
  error.name = 'AbortError';
  return error;
}

export function shouldAdjustConversationScrollOnItemSizeChange(
  item: Pick<VirtualItem, 'end'>,
  scrollOffset: number | null,
): boolean {
  // anchorTo 负责估高下的结构归位；真实尺寸与估高的残差仍必须补偿。
  return item.end <= (scrollOffset ?? 0);
}

export function requireConversationVirtualItemKey(
  items: readonly ConversationVisualRow[],
  index: number,
): string {
  const item = items[index];
  if (!item) {
    throw new Error(`Conversation virtualizer requested an unknown row index: ${index}`);
  }
  return item.key;
}

export interface ConversationPrependRenderTransaction {
  readonly active: Readonly<Ref<boolean>>;
  readonly revision: Readonly<Ref<number>>;
  readonly complete: () => void;
}

export function useConversationPrependRenderTransaction<T>(
  items: Readonly<Ref<readonly T[]>>,
  getKey: (item: T) => string,
): ConversationPrependRenderTransaction {
  const active = ref(false);
  const revision = ref(0);

  watch(
    () => {
      const first = items.value[0];
      return first ? getKey(first) : null;
    },
    (firstKey, previousFirstKey) => {
      if (previousFirstKey === null || firstKey === previousFirstKey) return;
      const previousFirstIndex = items.value.findIndex(item => getKey(item) === previousFirstKey);
      if (previousFirstIndex <= 0) return;

      active.value = true;
      revision.value += 1;
    },
    { flush: 'sync' },
  );

  return {
    active,
    revision,
    complete: () => {
      active.value = false;
    },
  };
}

function extractConversationRange(range: Range, pinStreamingTail: boolean): number[] {
  const indexes = new Set(defaultRangeExtractor(range));
  if (pinStreamingTail) {
    const firstPinnedIndex = Math.max(0, range.count - PINNED_STREAMING_TAIL_COUNT);
    for (let index = firstPinnedIndex; index < range.count; index += 1) {
      indexes.add(index);
    }
  }
  return Array.from(indexes).sort((left, right) => left - right);
}

function captureEstimateInvalidationAnchor(
  instance: Virtualizer<HTMLElement, HTMLElement>,
): ConversationEstimateInvalidationAnchor | null {
  const scrollOffset = instance.scrollOffset ?? instance.scrollElement?.scrollTop ?? 0;
  const anchorItem = instance.getVirtualItemForOffset(scrollOffset);
  if (!anchorItem || typeof anchorItem.key !== 'string') return null;
  return {
    rowKey: anchorItem.key,
    offsetFromRowStartPx: scrollOffset - anchorItem.start,
  };
}

function readRenderedRowGeometry(
  instance: Virtualizer<HTMLElement, HTMLElement>,
): readonly ViewportRowGeometry[] {
  return instance.getVirtualItems().flatMap(item => (
    typeof item.key === 'string' ? [{ key: item.key, start: item.start, end: item.end }] : []
  ));
}

function restoreViewportAnchor(input: {
  readonly anchor: ConversationEstimateInvalidationAnchor | null;
  readonly instance: Virtualizer<HTMLElement, HTMLElement>;
  readonly items: readonly ConversationVisualRow[];
  readonly scrollMode: ConversationScrollMode;
}): void {
  if (input.scrollMode === 'follow-bottom') {
    input.instance.scrollToEnd();
    return;
  }

  const anchor = input.anchor;
  if (!anchor) return;
  const index = input.items.findIndex(item => item.key === anchor.rowKey);
  if (index < 0) return;
  // measure() 只标记 memo 失效；先通过公开读取物化新 measurements，随后再解析 anchor offset。
  input.instance.getTotalSize();
  // 用行的真实起点，不用 getOffsetForIndex：后者把“行顶对齐视口顶”的目标钳到最大滚动量，
  // 锚定行在视口中下方（offset 为负）时会多减一截，正在看的回答因此往下跳。最终值由 scrollToOffset 钳位。
  const measurement = input.instance.measurementsCache[index];
  if (!measurement) return;
  input.instance.scrollToOffset(measurement.start + anchor.offsetFromRowStartPx);
}

export function useTanstackConversationVirtualizer(params: {
  readonly items: Readonly<Ref<readonly ConversationVisualRow[]>>;
  readonly enabled: ComputedRef<boolean>;
  readonly isStreaming: ComputedRef<boolean>;
  readonly scrollMode: ComputedRef<ConversationScrollMode>;
  readonly scrollElement: Ref<HTMLElement | null | undefined>;
  readonly scrollMargin: ComputedRef<number>;
  readonly scrollEndThreshold: ComputedRef<number>;
  readonly estimationWidthPx: Readonly<Ref<number>>;
  readonly onScrollApplied?: (deltaPx: number, isSizeAdjustment: boolean) => void;
}) {
  const activeTimelineScrollCleanups = new Set<() => void>();
  let estimateInvalidationRevision = 0;
  // 最近一次渲染时可见（含 overscan）行的几何。行被移除的同步 watcher 里 items 已是新数组，
  // virtualizer 却还停在旧选项上，按新数组下标读 measurementsCache 对不上行，只能用渲染时记下的几何。
  let renderedRowGeometry: readonly ViewportRowGeometry[] = [];
  const prependTransaction = useConversationPrependRenderTransaction(
    params.items,
    item => item.key,
  );
  const scrollBridge = createVueVirtualizerScrollBridge({
    shouldDeferExplicitScroll: () => prependTransaction.active.value,
    onDeferredExplicitScrollApplied: prependTransaction.complete,
    onScrollApplied: params.onScrollApplied,
  });
  const virtualizer = useVirtualizer<HTMLElement, HTMLElement>(computed(() => {
    // count、estimateSize、getItemKey 必须描述同一份行数组。virtual-core 的测量是惰性的：
    // 没渲染过的行，key 在被读到时才用“当时那份选项”的 getItemKey 去算；同步新选项时它还会按旧行数
    // 向旧选项要旧末行的 key。闭包若读实时 items，行数变少（收起过程、切换窗口）时就会越界抛错，
    // 选项同步中断，列表停在旧几何上，直到重新挂载对话。
    const items = params.items.value;
    return {
      count: items.length,
      getScrollElement: () => params.scrollElement.value ?? null,
      initialOffset: () => params.scrollElement.value?.scrollTop ?? 0,
      estimateSize: (index: number) => items[index]?.estimatedHeight ?? 80,
      getItemKey: (index: number) => requireConversationVirtualItemKey(items, index),
      enabled: params.enabled.value,
      anchorTo: 'end',
      // 只在产品意图是“跟随底部”时让 virtual-core 跟随追加。用户在一问一答不足一屏的对话里点开过程时，
      // 几何上仍在底部，但他要从点开的位置往下读，不能被带到几百步之后。
      followOnAppend: params.scrollMode.value === 'follow-bottom',
      scrollEndThreshold: params.scrollEndThreshold.value,
      scrollMargin: params.scrollMargin.value,
      paddingEnd: 0,
      rangeExtractor: range => extractConversationRange(range, params.isStreaming.value),
      overscan: 8,
      useAnimationFrameWithResizeObserver: false,
      // 首测缩短画布时浏览器可能直接钳位 scrollTop；原生 scrollend 重读真实位置，
      // 避免默认 debounce 把上一次 scroll 捕获的旧 offset 写回，导致顶部漏挂载。
      useScrollendEvent: true,
      scrollToFn: scrollBridge.scrollToFn,
      onChange: instance => {
        renderedRowGeometry = readRenderedRowGeometry(instance);
        scrollBridge.flushAfterRender(instance);
      },
    };
  }));

  watch(
    params.estimationWidthPx,
    (widthPx, previousWidthPx) => {
      if (widthPx === previousWidthPx) return;
      const instance = virtualizer.value;
      const scrollMode = params.scrollMode.value;
      const anchor = scrollMode === 'follow-bottom'
        ? null
        : captureEstimateInvalidationAnchor(instance);
      const revision = ++estimateInvalidationRevision;
      // virtual-core 不把 estimateSize 闭包变化作为 measurements memo 的依赖。
      // 先等待 width 对应的 rows/options 完整提交，再通过公开 API 清除旧几何；下一次
      // Vue 提交画布高度后，仍由 virtualizer 恢复底部或稳定 row key。
      void nextTick(() => {
        if (revision !== estimateInvalidationRevision) return;
        instance.measure();
        void nextTick(() => {
          if (revision !== estimateInvalidationRevision) return;
          restoreViewportAnchor({
            anchor,
            instance,
            items: params.items.value,
            scrollMode,
          });
        });
      });
    },
    // 必须同步捕获旧 geometry；若等到 pre/post flush，builder 已写入新估高，旧视口身份会丢失。
    { flush: 'sync' },
  );

  // 列表中段增减行时视口该停在哪。跟随底部时继续贴底：决策卡等行在对话打开后才读到，插在某一轮末尾，
  // 首尾行没变，virtual-core 不把它当追加，停在原位就离最新一轮差出整张卡。
  // 其余情况下移除行（本轮结束收起工作过程、用户收起折叠行）要保持正在看的行不动。
  // 必须同步捕获：此时 virtualizer 还是旧几何，等到 pre/post flush 新行已经写入测量。
  let middleChangeRevision = 0;
  watch(
    params.items,
    (next, previous) => {
      if (previous.length === 0 || next.length === 0) return;
      // 首尾变化属于窗口分页或追加，由 prepend 事务与 followOnAppend 负责。
      if (previous[0]?.key !== next[0]?.key || previous[previous.length - 1]?.key !== next[next.length - 1]?.key) {
        return;
      }
      const scrollMode = params.scrollMode.value;
      const nextKeys = new Set(next.map(item => item.key));
      const removed = previous.some(item => !nextKeys.has(item.key));
      const following = scrollMode === 'follow-bottom';
      // 跟随底部时移除行由浏览器钳位，本来就还在底部。
      if (following ? removed || next.length === previous.length : !removed) return;
      const instance = virtualizer.value;
      const anchor = following ? null : resolveRemovalViewportAnchor({
        previous: renderedRowGeometry,
        nextKeys,
        scrollOffset: instance.scrollOffset ?? params.scrollElement.value?.scrollTop ?? 0,
        viewportHeight: instance.scrollRect?.height ?? params.scrollElement.value?.clientHeight ?? 0,
      });
      if (!following && !anchor) return;
      const revision = ++middleChangeRevision;
      // 第一次 tick 后新行数提交到 virtualizer，第二次 tick 后画布高度提交，才能按新几何定位。
      void nextTick(() => {
        if (revision !== middleChangeRevision) return;
        void nextTick(() => {
          if (revision !== middleChangeRevision) return;
          restoreViewportAnchor({ anchor, instance, items: params.items.value, scrollMode });
        });
      });
    },
    { flush: 'sync' },
  );

  watch(
    prependTransaction.revision,
    () => scrollBridge.flushAfterRender(virtualizer.value),
    { flush: 'post' },
  );

  // virtual-core 3.17.3 只读实例属性；完整位于视口上方的首测误差始终需要补偿。
  virtualizer.value.shouldAdjustScrollPositionOnItemSizeChange = (item, _delta, instance) => {
    return shouldAdjustConversationScrollOnItemSizeChange(
      item,
      instance.scrollOffset,
    );
  };

  const visibleItems = computed<TanstackConversationVisibleItem[]>(() => (
    virtualizer.value.getVirtualItems().flatMap((virtualItem) => {
      const item = params.items.value[virtualItem.index];
      return item ? [{ item, index: virtualItem.index, virtualItem }] : [];
    })
  ));
  const totalHeight = computed(() => virtualizer.value.getTotalSize());
  const scrollOffset = computed(() => (
    virtualizer.value.scrollOffset
    ?? params.scrollElement.value?.scrollTop
    ?? 0
  ));
  const viewportHeight = computed(() => (
    virtualizer.value.scrollRect?.height
    ?? params.scrollElement.value?.clientHeight
    ?? 0
  ));
  const paddingTop = computed(() => {
    const first = visibleItems.value[0]?.virtualItem;
    return first ? Math.max(first.start - params.scrollMargin.value, 0) : 0;
  });
  const paddingBottom = computed(() => {
    const last = visibleItems.value[visibleItems.value.length - 1]?.virtualItem;
    return last
      ? Math.max(totalHeight.value - (last.end - params.scrollMargin.value), 0)
      : 0;
  });
  const timelinePositions = computed<TanstackConversationTimelinePosition[]>(() => {
    virtualizer.value.getTotalSize();
    const positions: TanstackConversationTimelinePosition[] = [];
    for (let index = 0; index < params.items.value.length; index += 1) {
      const item = params.items.value[index];
      const measurement = virtualizer.value.measurementsCache[index];
      if (!item?.isTurnStart || !measurement) continue;
      positions.push({
        visualTurnId: item.visualTurnId,
        startsUserTurn: item.turnContext.userMessageId !== null,
        top: measurement.start,
        height: measurement.size,
        measured: virtualizer.value.itemSizeCache.has(measurement.key),
      });
    }
    return positions;
  });

  const measureElement = (element: Element | ComponentPublicInstance | null): void => {
    if (element instanceof HTMLElement) virtualizer.value.measureElement(element);
  };

  const findVisualTurnIndex = (visualTurnId: ConversationVisualTurnId): number => (
    params.items.value.findIndex(item => item.isTurnStart && item.visualTurnId === visualTurnId)
  );

  const scrollToTarget = (
    target:
      | { readonly kind: 'row'; readonly findIndex: () => number; readonly topOffsetPx: number; readonly label: string }
      | { readonly kind: 'end' },
    signal?: AbortSignal,
  ): Promise<boolean> => {
    const targetIndex = (): number => (
      target.kind === 'row' ? target.findIndex() : params.items.value.length - 1
    );
    const initialIndex = targetIndex();
    if (target.kind === 'end' && initialIndex < 0) return Promise.resolve(true);
    if (initialIndex < 0) return Promise.resolve(false);

    return new Promise<boolean>((resolve, reject) => {
      let settled = false;
      let currentIndex = initialIndex;
      let previousTargetOffset: number | null = null;
      let stableFrameCount = 0;
      const startedAt = window.performance.now();

      const finish = (result: boolean, error?: Error): void => {
        if (settled) return;
        settled = true;
        verification.stop();
        signal?.removeEventListener('abort', handleAbort);
        activeTimelineScrollCleanups.delete(cancelForUnmount);
        if (error) reject(error);
        else resolve(result);
      };
      const handleAbort = (): void => finish(false, createTimelineScrollAbortError());
      const cancelForUnmount = (): void => finish(false);

      const resolveTargetOffset = (index: number): number | undefined => {
        if (target.kind === 'row' && target.topOffsetPx > 0) {
          const item = virtualizer.value.measurementsCache[index];
          return item ? virtualizer.value.getOffsetForAlignment(item.start - target.topOffsetPx, 'start') : undefined;
        }
        return virtualizer.value.getOffsetForIndex(index, target.kind === 'end' ? 'end' : 'start')?.[0];
      };

      const issueScroll = (index: number): void => {
        currentIndex = index;
        previousTargetOffset = null;
        stableFrameCount = 0;
        if (target.kind === 'end') virtualizer.value.scrollToEnd();
        else if (target.topOffsetPx > 0) {
          const offset = resolveTargetOffset(index);
          if (offset !== undefined) virtualizer.value.scrollToOffset(offset);
        } else virtualizer.value.scrollToIndex(index, { align: 'start' });
      };

      const verification = createFrameLoop(now => {
        const latestIndex = targetIndex();
        if (latestIndex < 0) {
          finish(false);
          return;
        }
        // 窗口 prepend/trim 会移动数字 index；导航身份始终由稳定行键决定。
        if (latestIndex !== currentIndex) {
          issueScroll(latestIndex);
          return;
        }

        const actualOffset = params.scrollElement.value?.scrollTop
          ?? virtualizer.value.scrollOffset
          ?? 0;
        const targetOffset = resolveTargetOffset(latestIndex);
        const landed = targetOffset !== undefined
          && Math.abs(actualOffset - targetOffset) < TIMELINE_SCROLL_SETTLE_EPSILON_PX;
        if (target.kind === 'row' && target.topOffsetPx > 0 && targetOffset !== undefined && !landed) {
          virtualizer.value.scrollToOffset(targetOffset);
        }

        const targetUnchanged = targetOffset !== undefined
          && previousTargetOffset !== null
          && Math.abs(targetOffset - previousTargetOffset) < TIMELINE_SCROLL_SETTLE_EPSILON_PX;

        // 流式输出期间底部仍可增长；连续贴底即可完成导航，不要求内容停止增长。
        stableFrameCount = (target.kind === 'end' || targetUnchanged) && landed ? stableFrameCount + 1 : 0;
        previousTargetOffset = targetOffset ?? null;
        if (stableFrameCount >= TIMELINE_SCROLL_STABLE_FRAME_COUNT) {
          finish(true);
          return;
        }
        if (now - startedAt >= TIMELINE_SCROLL_TIMEOUT_MS) {
          finish(false, new Error(`conversation scroll did not settle: ${target.kind === 'row' ? target.label : 'end'}`));
          return;
        }
      });

      activeTimelineScrollCleanups.add(cancelForUnmount);
      signal?.addEventListener('abort', handleAbort, { once: true });
      if (signal?.aborted) {
        handleAbort();
        return;
      }
      issueScroll(initialIndex);
      verification.start();
    });
  };

  const scrollToDecisionCard = async (
    decisionCardId: string,
    signal?: AbortSignal,
  ): Promise<boolean> => {
    const findIndex = () => findDecisionCardRowIndex(params.items.value, decisionCardId);
    if (findIndex() < 0) return false;

    const alignMountedCard = (skipIfVisible: boolean): boolean => {
      const el = params.scrollElement.value;
      const result = el ? resolveMountedDecisionCardScroll(el, decisionCardId, skipIfVisible) : null;
      if (!el || result === null) return false;
      if (typeof result === 'number' && Math.abs(result - el.scrollTop) >= TIMELINE_SCROLL_SETTLE_EPSILON_PX) {
        virtualizer.value.scrollToOffset(result);
      }
      return true;
    };

    if (alignMountedCard(true)) return true;
    const landed = await scrollToTarget({
      kind: 'row',
      findIndex,
      topOffsetPx: DECISION_CARD_SCROLL_TOP_OFFSET_PX,
      label: decisionCardId,
    }, signal);
    if (!landed || signal?.aborted) return false;

    await nextTick();
    if (signal?.aborted) return false;
    // 行内边距或同运行多张卡会让卡片顶边与行顶有差值，行落定后按卡片实测顶边修正一次。
    alignMountedCard(false);
    return true;
  };

  onUnmounted(() => {
    estimateInvalidationRevision += 1;
    middleChangeRevision += 1;
    for (const cleanup of [...activeTimelineScrollCleanups]) cleanup();
    activeTimelineScrollCleanups.clear();
  });

  return {
    visibleItems,
    virtualRows: visibleItems,
    paddingTop,
    paddingBottom,
    totalHeight,
    scrollOffset,
    viewportHeight,
    timelinePositions,
    measureElement,
    scrollToVisualTurn: (visualTurnId: ConversationVisualTurnId, signal?: AbortSignal) => (
      scrollToTarget({
        kind: 'row',
        findIndex: () => findVisualTurnIndex(visualTurnId),
        topOffsetPx: 0,
        label: visualTurnId,
      }, signal)
    ),
    scrollToDecisionCard,
    scrollToEndAndWait: (signal: AbortSignal) => scrollToTarget({ kind: 'end' }, signal),
    scrollToEnd: () => virtualizer.value.scrollToEnd(),
    getDistanceFromEnd: () => virtualizer.value.getDistanceFromEnd(),
  };
}

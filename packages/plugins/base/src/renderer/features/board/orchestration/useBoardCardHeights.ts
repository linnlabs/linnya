import { onBeforeUnmount, onMounted, shallowRef, watch, type Ref } from 'vue';

/**
 * 卡片的实际高度。标题占几行、标签换不换行只有排版后才知道，所以渲染后再量；
 * ResizeObserver 的回调在绘制之前，量到的高度当帧生效，看不到先错后对的跳动。
 */
export function useBoardCardHeights(options: {
  readonly trackRef: Ref<HTMLElement | null>;
  /** 变化时重新核对要观察哪些卡片。 */
  readonly rendered: () => unknown;
  /** 卡片显示哪些字段；变化后量过的高度全部作废。 */
  readonly layoutKey: () => string;
  /** 在高度生效前后各执行一半：返回值在新高度排好后调用，用来保持阅读位置。 */
  readonly beforeChange: () => () => void;
}) {
  const heights = new Map<string, number>();
  const revision = shallowRef(0);
  const observed = new Set<Element>();
  let observer: ResizeObserver | null = null;
  let cardWidth = 0;

  function measure(entries: readonly ResizeObserverEntry[]): void {
    const changed: [string, number][] = [];
    for (const { target, borderBoxSize } of entries) {
      const size = borderBoxSize[0];
      const rowId = target instanceof HTMLElement ? target.dataset.boardCardRowId : undefined;
      if (!size || !rowId || size.blockSize === 0) continue;
      if (size.inlineSize !== cardWidth) {
        // 列宽变了，标题换行跟着变：没画出来的卡片不再沿用旧高度。画出来的会在这一批里重新报到。
        cardWidth = size.inlineSize;
        heights.clear();
      }
      const height = Math.round(size.blockSize);
      if (heights.get(rowId) !== height) changed.push([rowId, height]);
    }
    if (changed.length === 0) return;
    const restore = options.beforeChange();
    for (const [rowId, height] of changed) heights.set(rowId, height);
    revision.value += 1;
    restore();
  }

  function syncObserved(): void {
    if (!observer) return;
    const current = new Set(
      options.trackRef.value?.querySelectorAll('[data-board-card-row-id]') ?? []
    );
    for (const el of observed) {
      if (current.has(el)) continue;
      observer.unobserve(el);
      observed.delete(el);
    }
    for (const el of current) {
      if (observed.has(el)) continue;
      observer.observe(el);
      observed.add(el);
    }
  }

  onMounted(() => {
    if (typeof ResizeObserver === 'undefined') return;
    observer = new ResizeObserver(measure);
    // 要画哪些卡片本身取决于量到的高度，两者互相引用，所以等挂载后才开始跟踪。
    watch(options.rendered, syncObserved, { flush: 'post', immediate: true });
  });
  onBeforeUnmount(() => observer?.disconnect());

  watch(options.layoutKey, () => {
    heights.clear();
    // 重新观察会立刻再报一次当前高度。
    observer?.disconnect();
    observed.clear();
    revision.value += 1;
  });

  return {
    heightOf(rowId: string): number | undefined {
      void revision.value;
      return heights.get(rowId);
    },
  };
}

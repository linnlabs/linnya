import { watch, type Ref } from 'vue';
import type { BaseGridScrollMetrics } from '../grid';

/** 容器级失效需要新的窗口，等新行数到达后复原用户的纵向阅读位置。 */
export function preserveWindowScroll(
  grid: Readonly<
    Ref<{
      getScrollMetrics(): BaseGridScrollMetrics;
      scrollToFraction(fraction: number): void;
    } | null>
  >,
  revision: () => number | undefined
) {
  let offset = 0;
  let suppressed = false;
  watch(
    revision,
    () => {
      if (suppressed) {
        offset = 0;
        return;
      }
      offset = grid.value?.getScrollMetrics().logicalScrollTop ?? 0;
    },
    { flush: 'pre' }
  );
  watch(
    () => grid.value?.getScrollMetrics().logicalMaxScrollTop,
    max => {
      if (suppressed) {
        suppressed = false;
        offset = 0;
        return;
      }
      if (!max || !offset) return;
      grid.value?.scrollToFraction(offset / max);
      offset = 0;
    },
    { flush: 'post' }
  );
  return {
    suppressNext() {
      suppressed = true;
      offset = 0;
    },
  };
}

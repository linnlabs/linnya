import { computed, watch, type ComputedRef, type Ref } from 'vue';
import { defaultRangeExtractor, observeElementRect, useVirtualizer, type Range, type Rect, type Virtualizer } from '@tanstack/vue-virtual';
import type { WorkspaceNode } from '../../../definitions/workspaceTree';
import type { FileTreeRow } from '../definitions/fileTreeRows';
import { fileTreeHeight, layoutFileTreeRows, scrollTopKeepingRowsInPlace } from '../functions/fileTreeRows';

/** 切到“对话”时文件面板只是藏起来，高度变成 0；忽略它，保留原来的行，切回来不用重新挂载。 */
const observeShownRect = (instance: Virtualizer<HTMLElement, Element>, callback: (rect: Rect) => void) => (
  observeElementRect(instance, rect => { if (rect.height > 0) callback(rect); })
);

/** 文件树只挂载可视范围附近的行。一行约占 0.15 MB，几百个条目全挂着会多占几十 MB。 */
export function useFileTreeWindow(options: {
  readonly scrollElement: Readonly<Ref<HTMLElement | null>>;
  readonly projectTree: Readonly<Ref<readonly WorkspaceNode[]>>;
  /** 滚出可视范围也不能卸载的行，否则焦点、拖动、菜单和没改完的名字会丢。 */
  readonly retainedNodeIds: Readonly<Ref<ReadonlySet<string | null>>>;
}): {
  readonly mountedRows: ComputedRef<FileTreeRow[]>;
  readonly totalHeight: ComputedRef<number>;
} {
  const rows = computed(() => layoutFileTreeRows(options.projectTree.value));
  const totalHeight = computed(() => fileTreeHeight(rows.value));

  const virtualizer = useVirtualizer(computed(() => {
    // 在这里读出来：保留的行一变就换新的 rangeExtractor，虚拟列表才会重算要挂载哪些行。
    const retained = rows.value.flatMap((row, index) => (
      options.retainedNodeIds.value.has(row.node.id) ? [index] : []
    ));
    return {
      count: rows.value.length,
      getScrollElement: () => options.scrollElement.value,
      estimateSize: (index: number) => (rows.value[index + 1]?.top ?? totalHeight.value) - (rows.value[index]?.top ?? 0),
      getItemKey: (index: number) => rows.value[index]?.node.id ?? index,
      // 上下各多挂约一屏，快速滚动时不会先看到空白。
      overscan: 24,
      rangeExtractor: (range: Range) => (
        [...new Set([...defaultRangeExtractor(range), ...retained])].sort((a, b) => a - b)
      ),
      // 首次渲染还没量到高度，先按常见的侧栏高度挂载，避免空一帧。
      initialRect: { width: 0, height: 720 },
      observeElementRect: observeShownRect,
    };
  }));

  // 行是绝对定位的，树变动时浏览器不会替我们对齐，也要到下一帧才通知滚动位置变了。
  // 在绘制前自己对齐，再立刻按新位置补齐要挂载的行，否则会跳一下或少画几行。
  watch(rows, (next, previous) => {
    const element = options.scrollElement.value;
    if (!element) return;
    const before = virtualizer.value.scrollOffset ?? 0;
    const target = scrollTopKeepingRowsInPlace(previous, next, before);
    if (target !== before) element.scrollTop = target;
    if (element.scrollTop !== before) element.dispatchEvent(new Event('scroll'));
  }, { flush: 'post' });

  return {
    mountedRows: computed(() => virtualizer.value.getVirtualItems().flatMap(({ index }) => rows.value[index] ?? [])),
    totalHeight,
  };
}

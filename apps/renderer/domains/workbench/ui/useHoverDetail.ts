import { computed, shallowRef, type Ref } from 'vue';
import { rendererUiOverlayLayer, useAnchoredPosition, useEscapeLayer } from '@linnya/renderer-ui';

interface DetailPanel {
  readonly element: HTMLElement | null;
}

/**
 * 工作条和时间格共用的悬停详情：一张图只挂一个浮层，跟着指到或聚焦的那一块走。
 * 这里只记是哪一块，内容由 `resolve` 按最新数据取，重读后那一块没了就收起。
 */
export function useHoverDetail<Target, Detail>(
  panel: Readonly<Ref<DetailPanel | null>>, resolve: (target: Target) => Detail | null,
) {
  const anchor = shallowRef<{ readonly element: HTMLElement; readonly target: Target } | null>(null);
  const detail = computed(() => anchor.value && resolve(anchor.value.target));
  const shown = () => detail.value !== null;
  const { style } = useAnchoredPosition({
    anchor: () => anchor.value?.element ?? null,
    floating: () => panel.value?.element ?? null,
    open: shown,
    placement: { side: 'bottom', align: 'start', gap: 8 },
  });

  function preview(event: Event, target: Target): void {
    const element = event.currentTarget;
    if (element instanceof HTMLElement) anchor.value = { element, target };
  }
  function clear(): void {
    anchor.value = null;
  }
  /** 鼠标和键盘焦点可能在两块上，离开其中一块不能收掉另一块的详情。 */
  function leave(event: Event): void {
    if (anchor.value?.element === event.currentTarget) clear();
  }
  useEscapeLayer({ active: shown, onEscape: clear });

  return {
    detail,
    style: computed(() => ({ ...style.value, zIndex: rendererUiOverlayLayer('tooltip') })),
    preview, leave, clear,
  };
}

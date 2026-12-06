import { computed, ref, unref, watch } from 'vue';
import type { ComputedRef, Ref } from 'vue';
import type { CustomSelectOptionsAlign, CustomSelectOptionsMotionDirection, DropdownPanelPositionStyle } from '../definitions/selectMenu';
import { rendererUiOverlayLayer } from '../../overlays';
import { anchoredMotionStyle, useAnchoredPosition } from '../../anchored-position';

interface UseDropdownPanelPositionOptions {
  isPortalMode: Readonly<Ref<boolean>>;
  /** 手动模式由外层容器定位，入场变量也由外层给，面板从它继承，这里不写。 */
  manualMode: boolean;
  /** 面板在触发器上方还是下方：内联面板由 CSS 照此摆放；Portal 面板以它为首选，放不下翻到另一侧。 */
  motionDirection: Readonly<Ref<CustomSelectOptionsMotionDirection>>;
  /** 面板与触发器的距离。 */
  gap: Readonly<Ref<number>>;
  /** 左沿还是右沿对齐触发器：内联面板由 CSS 照此摆放，Portal 面板交给锚定定位；两者都按它选入场的角。 */
  align: Readonly<Ref<CustomSelectOptionsAlign>>;
  isOpen: Readonly<Ref<boolean>>;
  selectRef: Ref<HTMLElement | null>;
  optionsRef: Ref<HTMLElement | null>;
  minWidth: Readonly<Ref<string>>;
  optionsMaxHeight: Readonly<Ref<string>>;
  optionsOverflow: Readonly<Ref<string>>;
}

interface UseDropdownPanelPositionResult {
  optionsPanelStyle: ComputedRef<DropdownPanelPositionStyle>;
}

const VIEWPORT_MARGIN = 8;

/** 只认像素值；百分比等相对写法在 Portal 里没有参照，按 0 处理（即与触发器同宽）。 */
function readPixelWidth(value: string): number {
  const match = /^(\d+(?:\.\d+)?)px$/.exec(value.trim());
  return match ? Number(match[1]) : 0;
}

/** 主菜单面板定位：普通模式留在组件内，Portal 模式由锚定定位贴着触发器摆放。 */
export function useDropdownPanelPosition({
  isPortalMode,
  manualMode,
  motionDirection,
  gap,
  align,
  isOpen,
  selectRef,
  optionsRef,
  minWidth,
  optionsMaxHeight,
  optionsOverflow,
}: UseDropdownPanelPositionOptions): UseDropdownPanelPositionResult {
  const portalOpen = computed(() => unref(isOpen) && unref(isPortalMode));
  const panelWidth = ref(0);
  const anchored = useAnchoredPosition({
    anchor: selectRef,
    floating: optionsRef,
    open: portalOpen,
    placement: () => ({
      side: unref(motionDirection) === 'up' ? 'top' : 'bottom',
      align: unref(align),
      gap: unref(gap),
      viewportMargin: VIEWPORT_MARGIN,
    }),
  });

  // 宽度要在面板渲染前定下来：定位按渲染后的布局宽度算，左右收边才对。
  watch(portalOpen, (open) => {
    const trigger = unref(selectRef);
    if (!open || !trigger) return;
    // Portal 面板默认与触发器同宽；以像素给出的 minWidth 可以撑宽，但不超过视口。
    panelWidth.value = Math.min(
      Math.max(trigger.getBoundingClientRect().width, readPixelWidth(unref(minWidth))),
      window.innerWidth - VIEWPORT_MARGIN * 2,
    );
  }, { immediate: true });

  const optionsPanelStyle = computed<DropdownPanelPositionStyle>(() => {
    const sizeOverrides = {
      ...(unref(optionsMaxHeight) ? { maxHeight: unref(optionsMaxHeight) } : {}),
      ...(unref(optionsOverflow) ? { overflow: unref(optionsOverflow) } : {}),
    };
    if (!unref(isPortalMode)) {
      if (manualMode) return { minWidth: unref(minWidth), ...sizeOverrides };
      // 内联面板由 CSS 摆在触发器正下方或正上方、按 align 左对齐或右对齐（CustomSelect.css），按方向与对齐取对应的角长出来。
      return {
        minWidth: unref(minWidth),
        '--linnya-select-options-gap': `${unref(gap)}px`,
        ...anchoredMotionStyle(unref(motionDirection) === 'up' ? 'top' : 'bottom', unref(align)),
        ...sizeOverrides,
      };
    }
    return {
      ...anchored.style.value,
      width: `${panelWidth.value}px`,
      zIndex: rendererUiOverlayLayer('portalMenu'),
      ...sizeOverrides,
    };
  });

  return { optionsPanelStyle };
}

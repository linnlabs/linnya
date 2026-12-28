// 子菜单逻辑：处理悬停、位置计算、延迟关闭等

import { nextTick, onBeforeUnmount, ref, shallowRef } from 'vue';
import type { Ref } from 'vue';
import type {
  CustomSelectOption,
  CustomSelectOptionValue,
  DropdownPanelPositionStyle,
} from '../definitions/selectMenu';
import {
  isSubmenuAnchorVisible,
  resolveSubmenuPosition,
  submenuViewportSize,
} from '../functions/submenuGeometry';
import { RENDERER_UI_OVERLAY_LAYER_VALUES } from '../../overlays';
import { useFrameBatch, useTimer } from '../../scheduling';

/** 指针离开主菜单后保留子菜单的时间，让斜着移向子菜单的指针短暂越过空隙也不会关掉它。 */
const SUBMENU_CLOSE_DELAY_MS = 200;

interface UseSubmenuOptions {
  optionsRef: Ref<HTMLElement | null>;
  submenuRef: Ref<HTMLElement | null>;
}

/**
 * 子菜单 Teleport 到 body 后不再继承原菜单的堆叠上下文，因此需要读取完整祖先链。
 * 取最高显式层级而不是最近层级，才能越过 Modal overlay 等更外层容器。
 */
export function resolveSubmenuZIndex(startEl: HTMLElement): number {
  let highestZIndex: number = RENDERER_UI_OVERLAY_LAYER_VALUES.inlineMenu;
  let el: HTMLElement | null = startEl;
  while (el && el !== document.documentElement) {
    const style = window.getComputedStyle(el);
    const zIndexRaw = style.zIndex;
    const isPositioned = style.position !== 'static';
    if (isPositioned && zIndexRaw && zIndexRaw !== 'auto') {
      const zIndex = Number(zIndexRaw);
      if (!Number.isNaN(zIndex)) highestZIndex = Math.max(highestZIndex, zIndex);
    }
    el = el.parentElement;
  }
  return highestZIndex + 1;
}

/** 两个选项对象是否是菜单里的同一项；没有 value 的项（信息面板等）只能按对象本身认。 */
export function isSameOption<Value extends CustomSelectOptionValue>(
  left: CustomSelectOption<Value> | null,
  right: CustomSelectOption<Value> | null
): boolean {
  if (left === right) return true;
  return left?.value !== undefined && left.value !== null && left.value === right?.value;
}

/** 子菜单的显示、定位和焦点交接共用一次可取消的打开生命周期。 */
export function useSubmenu<Value extends CustomSelectOptionValue>({
  optionsRef,
  submenuRef,
}: UseSubmenuOptions) {
  const hoveredOptionWithChildren = shallowRef<CustomSelectOption<Value> | null>(null);
  const submenuPosition = ref<DropdownPanelPositionStyle>({ top: '0px', left: '0px' });
  const submenuCloseTimer = useTimer();
  // 打开、滚动、窗口缩放都会请求定位，同一帧只量一次。
  const positionFrame = useFrameBatch(positionAndHandOff);
  let opening = 0;
  let anchor: HTMLElement | null = null;
  let onVisible: (() => void) | undefined;

  function clearSubmenuCloseTimer() {
    submenuCloseTimer.cancel();
  }

  function cancelPositioning() {
    opening += 1;
    onVisible = undefined;
    positionFrame.cancel();
    window.removeEventListener('scroll', handleAncestorScroll, true);
    window.removeEventListener('resize', repositionSubmenu);
  }

  function closeSubmenu() {
    cancelPositioning();
    clearSubmenuCloseTimer();
    anchor = null;
    hoveredOptionWithChildren.value = null;
  }

  function positionSubmenu() {
    const parentElement = anchor;
    const menuElement = optionsRef.value;
    const panel = submenuRef.value;
    const option = hoveredOptionWithChildren.value;
    if (!parentElement || !menuElement || !panel || !option) return false;

    const parentRect = parentElement.getBoundingClientRect();
    const menuRect = menuElement.getBoundingClientRect();
    const viewport = { width: window.innerWidth, height: window.innerHeight };
    if (!parentElement.isConnected || !isSubmenuAnchorVisible(parentRect, menuRect, viewport)) {
      closeSubmenu();
      return false;
    }

    const size = submenuViewportSize(viewport);
    const sizeStyle =
      option.isPanel || option.isColorPicker
        ? {}
        : {
            '--linnya-ui-select-menu-available-width': `${size.width}px`,
            '--linnya-ui-select-menu-available-height': `${size.height}px`,
          };
    // 先约束再测量，不能拿长列表的自然高度定位；CSS 与 JS 共用同一视口事实。
    for (const [name, value] of Object.entries(sizeStyle)) panel.style.setProperty(name, value);

    // 父菜单进入动画含 translateY；相对 rect 抵消动画，但保留滚动造成的父项偏移。
    const offsetParent = menuElement.offsetParent;
    const fixedTop = Number.parseFloat(menuElement.style.top);
    const layoutMenuTop =
      offsetParent instanceof HTMLElement
        ? offsetParent.getBoundingClientRect().top + menuElement.offsetTop
        : Number.isFinite(fixedTop)
          ? fixedTop
          : menuRect.top;
    const parentTop = layoutMenuTop + parentRect.top - menuRect.top;
    const position = resolveSubmenuPosition({
      parent: {
        top: parentTop,
        bottom: parentTop + parentRect.height,
        left: parentRect.left,
        right: parentRect.right,
        width: parentRect.width,
        height: parentRect.height,
      },
      menu: menuRect,
      panel: panel.getBoundingClientRect(),
      viewport,
    });
    submenuPosition.value = {
      position: 'fixed',
      top: `${position.top}px`,
      left: `${position.left}px`,
      visibility: 'visible',
      zIndex: resolveSubmenuZIndex(parentElement),
      ...sizeStyle,
    };
    return true;
  }

  function positionAndHandOff() {
    // 每次关闭／切换都会先 cancelPositioning 取消这一帧，所以此刻的 opening 就是发起定位时那一次打开。
    const currentOpening = opening;
    if (!positionSubmenu()) return;
    // reactive style 提交后才移焦点，且关闭／切换／卸载不能被旧回调重新抢焦点。
    void nextTick(() => {
      if (opening !== currentOpening) return;
      const ready = onVisible;
      onVisible = undefined;
      ready?.();
    });
  }

  function schedulePosition() {
    if (!anchor) return;
    positionFrame.request();
  }

  function repositionSubmenu() {
    schedulePosition();
  }

  function handleAncestorScroll(event: Event) {
    if (
      event.target === document ||
      (event.target instanceof Element && anchor && event.target.contains(anchor))
    ) {
      repositionSubmenu();
    }
  }

  async function openSubmenu(
    option: CustomSelectOption<Value>,
    parentElement: EventTarget | null,
    afterVisible?: () => void
  ) {
    clearSubmenuCloseTimer();
    if (!option.children?.length || !(parentElement instanceof HTMLElement)) {
      closeSubmenu();
      return;
    }

    if (hoveredOptionWithChildren.value === option && anchor === parentElement) {
      // 鼠标回到已展开父项时保留可见内容和焦点；键盘仍可请求进入现有子层。
      if (afterVisible) {
        onVisible = afterVisible;
        schedulePosition();
      }
      return;
    }
    cancelPositioning();
    const currentOpening = opening;
    anchor = parentElement;
    onVisible = afterVisible;
    hoveredOptionWithChildren.value = option;
    submenuPosition.value = {
      position: 'fixed',
      top: '0px',
      left: '0px',
      visibility: 'hidden',
      zIndex: resolveSubmenuZIndex(parentElement),
    };
    await nextTick();
    if (opening !== currentOpening) return;
    if (submenuRef.value) submenuRef.value.scrollTop = 0;
    window.addEventListener('scroll', handleAncestorScroll, true);
    window.addEventListener('resize', repositionSubmenu);
    schedulePosition();
  }

  /** 父菜单换了一批选项后，把展开着的父项换成新批次里的同一项；它不在了或没有子项了就收起。 */
  function syncOption(options: readonly CustomSelectOption<Value>[]) {
    const current = hoveredOptionWithChildren.value;
    if (current?.value === undefined || current.value === null) return;
    const next = options.find(option => isSameOption(option, current));
    if (next?.children?.length) hoveredOptionWithChildren.value = next;
    else closeSubmenu();
  }

  function handleOptionHover(option: CustomSelectOption<Value>, event: MouseEvent) {
    void openSubmenu(option, event.currentTarget);
  }

  function handleMainMenuLeave() {
    submenuCloseTimer.start(closeSubmenu, SUBMENU_CLOSE_DELAY_MS);
  }

  // 定位帧与关闭计时随组件卸载自动取消；滚动与缩放监听挂在 window 上，要自己摘掉。
  onBeforeUnmount(cancelPositioning);

  return {
    hoveredOptionWithChildren,
    submenuPosition,
    openSubmenu,
    repositionSubmenu,
    handleOptionHover,
    handleMainMenuLeave,
    keepSubmenuOpen: clearSubmenuCloseTimer,
    closeSubmenu,
    forceCloseSubmenu: closeSubmenu,
    syncOption,
  };
}

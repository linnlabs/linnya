import { isRef, nextTick, unref } from 'vue';
import type { Ref } from 'vue';
import type { DropdownElementReference } from '../definitions/selectMenu';
import { resolveAdjacentTabTarget } from '../../overlays';

type FocusDirection = 1 | -1 | 'first' | 'last';

interface UseSelectFocusNavigationOptions {
  manualMode: Readonly<Ref<boolean>>;
  disabled: Readonly<Ref<boolean>>;
  isOpen: Readonly<Ref<boolean>>;
  selectRef: Ref<HTMLElement | null>;
  optionsRef: Ref<HTMLElement | null>;
  submenuRef: Ref<HTMLElement | null>;
  nestedSubmenuRef: Ref<HTMLElement | null>;
  externalTriggerRef: Readonly<Ref<DropdownElementReference>>;
  restoreFocusOnClose?: Readonly<Ref<boolean>>;
  portalPanel?: Readonly<Ref<boolean>>;
  optionsPanelId: string;
  submenuPanelId: string;
  nestedSubmenuPanelId: string;
  toggle: () => void;
  close: () => void;
  closeSubmenu: () => void;
  closeNestedSubmenu: () => void;
  /** 键盘打开菜单后把焦点放到哪里；不传时放到选中项或首项。带搜索的菜单放到搜索框。 */
  focusOnOpen?: () => void;
}

/**
 * 最近一次输入是否来自键盘。菜单打开时要把焦点放到首项，浏览器只看“上一个焦点元素是否显示过焦点”，
 * 先按过键再右键也会判成键盘操作，所以按实际输入自行决定。监听挂在 window 捕获阶段，业务 stopPropagation 不影响。
 */
let lastInputWasKeyboard = false;
let inputTrackingInstalled = false;

function trackLastInput(): void {
  if (inputTrackingInstalled) return;
  inputTrackingInstalled = true;
  const options = { capture: true, passive: true } as const;
  window.addEventListener(
    'keydown',
    () => {
      lastInputWasKeyboard = true;
    },
    options
  );
  window.addEventListener(
    'pointerdown',
    () => {
      lastInputWasKeyboard = false;
    },
    options
  );
}

/** CustomSelect 内部的真实 DOM 焦点导航。 */
export function useSelectFocusNavigation({
  manualMode,
  disabled,
  isOpen,
  selectRef,
  optionsRef,
  submenuRef,
  nestedSubmenuRef,
  externalTriggerRef,
  restoreFocusOnClose,
  portalPanel,
  optionsPanelId,
  submenuPanelId,
  nestedSubmenuPanelId,
  toggle,
  close,
  closeSubmenu,
  closeNestedSubmenu,
  focusOnOpen,
}: UseSelectFocusNavigationOptions) {
  trackLastInput();

  function resolveTriggerElement(): HTMLElement | null {
    if (!unref(manualMode)) {
      const trigger = unref(selectRef)?.querySelector('.select-trigger');
      return trigger instanceof HTMLElement ? trigger : null;
    }

    const outerValue = unref(externalTriggerRef);
    const trigger = isRef(outerValue) ? outerValue.value : outerValue;
    return trigger instanceof HTMLElement ? trigger : null;
  }

  /**
   * 焦点此刻是否落在菜单以外的具体元素上。菜单收起时被聚焦的选项随之移除，焦点会落回 body；
   * 不在 body、也不在菜单自己的触发器与面板里，说明选项动作已把焦点交给了别处（就地改名框、
   * 弹出的输入框、对话框）。
   *
   * 面板按 id 在文档里找，不用模板 ref：收起时 ref 立即清空，面板却还在退场动画里、焦点仍停在
   * 淡出的选项上，用 ref 判断会误以为焦点已经移走而不归还。
   */
  function focusMovedOutside(): boolean {
    const active = document.activeElement;
    if (!(active instanceof Element) || active === document.body) return false;
    if (resolveTriggerElement()?.contains(active)) return false;
    return ![optionsPanelId, submenuPanelId, nestedSubmenuPanelId]
      .some(id => document.getElementById(id)?.contains(active));
  }

  /**
   * 归还焦点只为了不让焦点丢在 body 上，不能抢走选项动作交出去的焦点。手动模式在下一个宏任务才关闭
   * （见 CustomSelect 的 selectOption），调用方的输入框往往已经先聚焦，若照样还给触发器，
   * 输入框一失焦就提交，编辑随即结束。
   */
  function focusTrigger() {
    if (restoreFocusOnClose && !unref(restoreFocusOnClose)) return;
    if (focusMovedOutside()) return;
    resolveTriggerElement()?.focus();
  }

  function restoreTriggerFocus() {
    void nextTick(focusTrigger);
  }

  /**
   * 选中动作执行前先把焦点放回触发器（WAI-ARIA 菜单按钮的约定：选项动作开始时焦点已在触发器上）。
   * 选项动作若打开弹窗，弹窗打开时记下的“关闭后还给谁”才是触发器；否则记下的是随菜单卸载的选项按钮，
   * 弹窗关闭时无处可还，焦点落到 body。事后在 nextTick 里归还来不及：那时焦点已经进了弹窗，会被当成“交给别处”而放弃。
   * 动作自己要聚焦输入框等元素时，在这之后发生，不受影响。
   */
  function returnFocusToTriggerBeforeAction() {
    focusTrigger();
  }

  function focusFirstOrSelected(panel: HTMLElement | null) {
    if (!(panel instanceof HTMLElement)) return;
    // 开着的开关项不是“当前选中的那一项”，不抢初始焦点。
    const selected = panel.querySelector(
      'button.select-option.linnya-ui-is-selected:not(.linnya-ui-is-toggle):not(:disabled)'
    );
    const firstEnabled = panel.querySelector('button.select-option:not(:disabled)');
    // 子菜单放的是自绘面板（如色板）时没有菜单项，落在面板里第一个可用 Tab 到达的控件上。
    const target = selected ?? firstEnabled ?? panel.querySelector('[tabindex="0"]:not(:disabled)');
    if (!(target instanceof HTMLElement)) return;
    // focusVisible 尚未进 TS 的 DOM 类型；鼠标打开时焦点就位但不显示，键盘操作时才显示。
    const options: FocusOptions & { focusVisible: boolean } = {
      focusVisible: lastInputWasKeyboard,
    };
    target.focus(options);
  }

  function focusCurrentOption() {
    focusFirstOrSelected(unref(optionsRef));
  }

  function focusCurrentSubmenuOption() {
    focusFirstOrSelected(unref(submenuRef));
  }

  function focusCurrentNestedSubmenuOption() {
    focusFirstOrSelected(unref(nestedSubmenuRef));
  }

  function moveFocusWithinPanel(event: KeyboardEvent, direction: FocusDirection): boolean {
    if (!(event.currentTarget instanceof HTMLElement)) return false;
    if (event.target instanceof Element && event.target.closest('.option-inline-number'))
      return false;

    const options = Array.from(
      event.currentTarget.querySelectorAll<HTMLButtonElement>('button.select-option:not(:disabled)')
    );
    if (options.length === 0) return false;

    const activeIndex = options.findIndex(option => option === document.activeElement);
    const nextIndex =
      direction === 'first'
        ? 0
        : direction === 'last'
          ? options.length - 1
          : (activeIndex + direction + options.length) % options.length;
    options[nextIndex]?.focus();
    return true;
  }

  function handleOptionsKeydown(event: KeyboardEvent) {
    // 面板插槽里可以放输入框；拼音选字时的 Esc 和方向键归输入法。
    if (event.isComposing) return;
    if (event.key === 'Tab' && unref(portalPanel)) {
      // Portal 面板挂在 body 末尾，不拦截时 Tab 会离开弹窗里的触发位置。
      // 关闭菜单后按触发器在 DOM 里的顺序移到相邻控件，和菜单原位渲染时的 Tab 顺序一致。
      event.preventDefault();
      const trigger = resolveTriggerElement();
      const container = trigger?.closest<HTMLElement>('[role="dialog"], [role="alertdialog"]') ?? document.body;
      closeSubmenu();
      closeNestedSubmenu();
      close();
      const target = trigger ? resolveAdjacentTabTarget(container, trigger, event.shiftKey) : null;
      const options: FocusOptions & { focusVisible: boolean } = { focusVisible: true };
      (target ?? trigger)?.focus(options);
      return;
    }
    if (event.key === 'Escape') {
      // 自动模式由 CustomSelect 登记的浮层归属处理，焦点在触发器上时也一样。
      if (!unref(manualMode)) return;
      event.preventDefault();
      close();
      restoreTriggerFocus();
      return;
    }

    const direction: FocusDirection | null =
      event.key === 'ArrowDown'
        ? 1
        : event.key === 'ArrowUp'
          ? -1
          : event.key === 'Home'
            ? 'first'
            : event.key === 'End'
              ? 'last'
              : null;
    if (direction !== null && moveFocusWithinPanel(event, direction)) event.preventDefault();
  }

  function handleSubmenuKeydown(event: KeyboardEvent) {
    if (event.key === 'Escape' || event.key === 'ArrowLeft') {
      event.preventDefault();
      // 只收起这一级子菜单，不再交给整个菜单的 Escape。
      if (!unref(manualMode)) event.stopPropagation();
      const parent = unref(optionsRef)?.querySelector(`[aria-controls="${submenuPanelId}"]`);
      closeSubmenu();
      if (parent instanceof HTMLElement) void nextTick(() => parent.focus());
      return;
    }
    handleOptionsKeydown(event);
  }

  function handleNestedSubmenuKeydown(event: KeyboardEvent) {
    if (event.key === 'Escape' || event.key === 'ArrowLeft') {
      event.preventDefault();
      event.stopPropagation();
      const parent = unref(submenuRef)?.querySelector(`[aria-controls="${nestedSubmenuPanelId}"]`);
      closeNestedSubmenu();
      if (parent instanceof HTMLElement) void nextTick(() => parent.focus());
      return;
    }
    handleOptionsKeydown(event);
  }

  function openFromKeyboard() {
    if (unref(manualMode) || unref(disabled)) return;
    if (!unref(isOpen)) toggle();
    void nextTick(focusOnOpen ?? focusCurrentOption);
  }

  return {
    focusCurrentOption,
    focusCurrentSubmenuOption,
    focusCurrentNestedSubmenuOption,
    handleOptionsKeydown,
    handleSubmenuKeydown,
    handleNestedSubmenuKeydown,
    openFromKeyboard,
    restoreTriggerFocus,
    returnFocusToTriggerBeforeAction,
  };
}

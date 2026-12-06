import { containsWithControlledPopups } from '@linnya/renderer-ui';
import { computed, onBeforeUnmount, onMounted, shallowRef, watch, type Ref } from 'vue';
import type { ElementPropertyAnchor, ElementPropertySize } from '../definitions/elementPropertyToolbar';
import { resolveElementPropertyToolbarPosition } from '../functions/elementPropertyToolbarGeometry';

/**
 * 仅拥有浮条本身的位置和键盘、指针交接，不读取选择 store，也不消费画布指针。
 * 下拉菜单由共享的 ToolbarMenuButton 各自开关和定位；它们移到了 body，按钮用 aria-controls 指向，
 * 这里判断“指针是否落在浮条上”时把正打开的菜单一起算进来。
 */
export function useElementPropertyToolbar(options: {
  readonly anchor: Readonly<Ref<ElementPropertyAnchor>>;
  readonly deleteSelected: () => void;
  readonly toolbarElement: Readonly<Ref<HTMLElement | null>>;
}) {
  const toolbarSize = shallowRef<ElementPropertySize | null>(null);
  const position = computed(() => toolbarSize.value
    ? resolveElementPropertyToolbarPosition(options.anchor.value, toolbarSize.value)
    : null);

  function handoffNumberInput(event: PointerEvent): void {
    const target = event.target;
    const toolbar = options.toolbarElement.value;
    if (!(target instanceof Node) || !toolbar || containsWithControlledPopups(toolbar, target)) return;
    // 先交接数字 change，再让这一次指针事件继续选择 B；不能在切换后把 A 的草稿写给 B。
    const active = document.activeElement;
    if (active instanceof HTMLElement && containsWithControlledPopups(toolbar, active)) active.blur();
  }
  function handleToolbarKeydown(event: KeyboardEvent): void {
    event.stopPropagation();
    // Stage 对普通按钮默认屏蔽删除；这里是属性工具条的显式用户意图，交回同一删除入口。
    // 打开的菜单在 body 里，它们的按键不会冒泡到这里；输入框里的删除键是在改数字。
    if (!(event.target instanceof HTMLInputElement) && (event.key === 'Delete' || event.key === 'Backspace')) {
      event.preventDefault();
      options.deleteSelected();
    }
  }
  function measure(element: HTMLElement | null): void {
    if (!element) { toolbarSize.value = null; return; }
    const rect = element.getBoundingClientRect();
    if (toolbarSize.value?.width !== rect.width || toolbarSize.value?.height !== rect.height) {
      toolbarSize.value = { width: rect.width, height: rect.height };
    }
  }
  const observer = new ResizeObserver(() => measure(options.toolbarElement.value));
  watch(options.toolbarElement, toolbar => {
    observer.disconnect();
    if (toolbar) observer.observe(toolbar);
    measure(toolbar);
  }, { flush: 'post' });
  onMounted(() => document.addEventListener('pointerdown', handoffNumberInput, true));
  onBeforeUnmount(() => {
    observer.disconnect();
    document.removeEventListener('pointerdown', handoffNumberInput, true);
  });
  return { position, handleToolbarKeydown };
}

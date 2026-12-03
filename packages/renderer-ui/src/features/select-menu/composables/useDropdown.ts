import { isRef, ref, unref } from 'vue';
import type { Ref } from 'vue';
import type { DropdownElementReference } from '../definitions/selectMenu';
import { useOutsideClick } from './useOutsideClick';

interface UseDropdownOptions {
  manualMode?: boolean;
  containerRef?: Ref<HTMLElement | null> | null;
  externalTriggerRef?: Ref<DropdownElementReference> | DropdownElementReference;
  dropdownRef?: Ref<DropdownElementReference> | DropdownElementReference;
  additionalContentRefs?: readonly Ref<HTMLElement | null>[];
  onClose?: (() => void) | null;
}

function resolveElement(
  reference: Ref<DropdownElementReference> | DropdownElementReference | undefined,
): HTMLElement | null {
  const outerValue = isRef(reference) ? reference.value : reference;
  const element = isRef(outerValue) ? outerValue.value : outerValue;
  return element instanceof HTMLElement ? element : null;
}

/** 管理下拉框的开关状态与点击外部关闭行为。 */
export function useDropdown({
  manualMode = false,
  containerRef = null,
  externalTriggerRef = null,
  dropdownRef = null,
  additionalContentRefs = [],
  onClose = null,
}: UseDropdownOptions = {}) {
  const isOpen = ref(false);

  const toggle = () => {
    if (!manualMode) isOpen.value = !isOpen.value;
  };

  const open = () => {
    if (!manualMode) isOpen.value = true;
  };

  const close = () => {
    if (manualMode && onClose) {
      onClose();
      return;
    }
    isOpen.value = false;
  };

  // 手动模式的菜单在打开它的那次点击里才挂载，useOutsideClick 只认挂载后开始的按压，不会被这次点击关掉。
  useOutsideClick({
    isInside: target =>
      Boolean(unref(containerRef)?.contains(target)) ||
      Boolean(resolveElement(dropdownRef)?.contains(target)) ||
      // Teleport 只改变 DOM 位置；子菜单和自定义控件仍属于同一次菜单交互。
      additionalContentRefs.some(reference => reference.value?.contains(target)) ||
      Boolean(resolveElement(externalTriggerRef)?.contains(target)),
    onOutside: close,
  });

  return { isOpen, toggle, open, close };
}

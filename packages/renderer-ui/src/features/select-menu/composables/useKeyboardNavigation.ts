import { nextTick, ref, unref, watch } from 'vue';
import type { Ref } from 'vue';
import type {
  CustomSelectKeyboardNavigationInput,
  CustomSelectOption,
  CustomSelectOptionValue,
} from '../definitions/selectMenu';

interface UseKeyboardNavigationOptions<Value extends CustomSelectOptionValue> {
  options: Readonly<Ref<readonly CustomSelectOption<Value>[]>> | readonly CustomSelectOption<Value>[];
  optionsRef: Ref<HTMLElement | null>;
  onSelect: (option: CustomSelectOption<Value>) => void;
  enabled?: boolean;
  /** 是否把 Tab 也当作确认选中（如 @ 建议菜单）；带搜索框的下拉仍保留 Tab 移出焦点。 */
  acceptTab?: boolean;
  /** 当前高亮项有子菜单时，右方向键或回车请求展开子菜单；返回 true 表示已接管。 */
  onOpenSubmenu?: (option: CustomSelectOption<Value>, index: number) => boolean;
  /** 上下移动高亮项后的回调，例如收起已经展开的子菜单。 */
  onNavigate?: () => void;
}

/** 编辑器场景使用的高亮项键盘导航，不搬移真实 DOM 焦点。 */
export function useKeyboardNavigation<Value extends CustomSelectOptionValue>({
  options,
  optionsRef,
  onSelect,
  enabled = false,
  acceptTab = false,
  onOpenSubmenu,
  onNavigate,
}: UseKeyboardNavigationOptions<Value>) {
  const selectedIndex = ref(-1);
  const getOptions = (): readonly CustomSelectOption<Value>[] => unref(options);

  const findNextValidIndex = (currentIndex: number, direction: number): number => {
    const currentOptions = getOptions();
    if (currentOptions.length === 0) return -1;

    let nextIndex = currentIndex;
    let attempts = 0;
    const totalItems = currentOptions.length;
    do {
      nextIndex = (nextIndex + direction + totalItems) % totalItems;
      attempts += 1;
    } while (
      (currentOptions[nextIndex]?.isSeparator
        || currentOptions[nextIndex]?.isGroup
        || currentOptions[nextIndex]?.disabled)
      && attempts <= totalItems
    );

    if (
      attempts > totalItems
      || currentOptions[nextIndex]?.isSeparator
      || currentOptions[nextIndex]?.isGroup
      || currentOptions[nextIndex]?.disabled
    ) return -1;
    return nextIndex;
  };

  // 按高亮类名找元素，不按子元素序号：面板顶部可能有搜索框或业务插槽，序号会错位。
  const scrollToSelectedItem = () => {
    void nextTick(() => {
      if (!optionsRef.value || selectedIndex.value === -1) return;
      const option = optionsRef.value.querySelector('.select-option.linnya-ui-is-keyboard-selected');
      // 一组的第一项连同上面的组标题一起露出；回到整张列表的第一项时就是回到顶部。
      const groupTitle = option?.previousElementSibling;
      if (groupTitle?.classList.contains('select-group-title')) groupTitle.scrollIntoView({ block: 'nearest' });
      option?.scrollIntoView({ block: 'nearest' });
    });
  };

  const onKeyDown = ({ event }: CustomSelectKeyboardNavigationInput): boolean => {
    if (!enabled || event.isComposing) return false;
    const currentOptions = getOptions();
    if (currentOptions.length === 0) return false;

    let direction = 0;
    if (event.key === 'ArrowUp') direction = -1;
    if (event.key === 'ArrowDown') direction = 1;
    if (direction !== 0) {
      event.preventDefault();
      if (selectedIndex.value === -1) selectedIndex.value = findNextValidIndex(-1, 1);
      const nextIndex = findNextValidIndex(selectedIndex.value, direction);
      if (nextIndex !== -1) {
        selectedIndex.value = nextIndex;
        scrollToSelectedItem();
        onNavigate?.();
      }
      return true;
    }

    if (event.key === 'ArrowRight') {
      if (selectedIndex.value === -1) return false;
      const currentOption = currentOptions[selectedIndex.value];
      if (
        currentOption
        && !currentOption.isSeparator
        && !currentOption.isGroup
        && !currentOption.disabled
        && currentOption.children?.length
        && onOpenSubmenu?.(currentOption, selectedIndex.value)
      ) {
        event.preventDefault();
        return true;
      }
      return false;
    }

    const isConfirmKey = event.key === 'Enter' || (acceptTab && event.key === 'Tab');
    if (!isConfirmKey) return false;
    event.preventDefault();
    if (selectedIndex.value === -1) selectedIndex.value = findNextValidIndex(-1, 1);
    const selectedOption = currentOptions[selectedIndex.value];
    if (
      !selectedOption
      || selectedOption.isSeparator
      || selectedOption.isGroup
      || selectedOption.disabled
    ) {
      return true;
    }
    if (selectedOption.children?.length && !selectedOption.allowDirectSelect && onOpenSubmenu) {
      onOpenSubmenu(selectedOption, selectedIndex.value);
      return true;
    }
    onSelect(selectedOption);
    return true;
  };

  const updateSelectedIndex = (index: number) => {
    if (enabled) selectedIndex.value = index;
  };

  const resetSelectedIndex = () => {
    if (enabled) selectedIndex.value = findNextValidIndex(-1, 1);
  };

  // 换了一批候选（筛选）时高亮回到第一项，列表也滚回去；否则先滚到后面再输入，高亮的第一项在可视区外。
  resetSelectedIndex();
  watch(getOptions, () => {
    resetSelectedIndex();
    scrollToSelectedItem();
  });
  return { selectedIndex, onKeyDown, updateSelectedIndex, resetSelectedIndex };
}

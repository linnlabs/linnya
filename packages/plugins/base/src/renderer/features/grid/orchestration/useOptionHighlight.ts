import { nextTick, ref } from 'vue';
import type { PopoverList } from '@linnya/renderer-ui';

/**
 * 单元格候选列表（选项、关系、负责人）的高亮：焦点在搜索框里，高亮表示回车会选哪一项。
 * 滚动只跟着键盘和筛选走，鼠标改高亮（模板里的 mousemove）时不滚。
 *
 * 高亮的行带 data-highlighted，滚动按它找行。模板监听 mousemove 而不是 mouseenter：指针停着、列表自己打开、滚动或刷新时浏览器会补发 mouseenter，直接回车就选错。
 */
export function useOptionHighlight() {
  const highlightedIndex = ref(0);
  /** 滚动容器；同一时刻只有一张列表。 */
  const optionListRef = ref<InstanceType<typeof PopoverList> | null>(null);

  function moveTo(index: number): void {
    highlightedIndex.value = index;
    void nextTick(() => {
      const list = optionListRef.value?.element;
      if (!list) return;
      // 第一项上面可能还有分组标题，回到第一项就回到顶部。
      if (index === 0) list.scrollTop = 0;
      else list.querySelector('[data-highlighted="true"]')?.scrollIntoView({ block: 'nearest' });
    });
  }

  /** 方向键：到头后从另一端接着走。 */
  function moveHighlight(step: 1 | -1, total: number): void {
    if (total > 0) moveTo((highlightedIndex.value + step + total) % total);
  }

  /** 换了一批候选：高亮和列表都回到开头。 */
  function resetHighlight(): void {
    moveTo(0);
  }

  return { highlightedIndex, optionListRef, moveHighlight, resetHighlight };
}

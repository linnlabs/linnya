<template>
  <div ref="floating" class="editor-suggestion-popup" :style="style">
    <slot :motion-direction="motionDirection" />
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import {
  anchoredMotionDirection,
  useAnchoredPosition,
  type DropdownMotionDirection,
} from '@linnya/renderer-ui';

/**
 * 编辑器里随输入弹出的建议菜单（斜杠菜单、@ 文档引用、文献引用）的定位外壳。
 * 定位走 renderer-ui 唯一入口 useAnchoredPosition：以光标矩形为虚拟锚点贴在下方，放不下翻到上方，
 * 跟随滚动与缩放；实际展开方向交给插槽里的 CustomSelect（optionsMotionDirection），
 * 进场动效由 CustomSelect 自带的 DropdownTransition 负责，这里不再另写动画。
 */
const props = defineProps<{
  /** Tiptap Suggestion 给的光标矩形读取函数；没有时浮层不定位。 */
  readonly clientRect?: (() => DOMRect | null) | null;
}>();
defineSlots<{ default(props: { motionDirection: DropdownMotionDirection }): unknown }>();

const floating = ref<HTMLElement | null>(null);
const anchor = computed(() => {
  const read = props.clientRect;
  if (!read) return null;
  return { getBoundingClientRect: () => read() ?? new DOMRect() };
});
const anchored = useAnchoredPosition({
  anchor,
  floating,
  open: () => anchor.value !== null,
  placement: { side: 'bottom', align: 'start', gap: 6 },
});
const style = computed(() => ({ ...anchored.style.value, zIndex: 'var(--linnya-ui-layer-popover)' }));
const motionDirection = computed(() => anchoredMotionDirection(anchored.side.value));
</script>

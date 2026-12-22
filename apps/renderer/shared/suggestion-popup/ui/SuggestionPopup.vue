<template>
  <div ref="floating" :style="style">
    <slot />
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import { onClickOutside } from '@vueuse/core';
import { useAnchoredPosition } from '@linnya/renderer-ui';

/**
 * 随输入弹出的建议菜单的定位外壳，编辑器（斜杠菜单、@ 文档引用、文献引用）与对话输入框（@ 引用）共用。
 * 定位走 renderer-ui 唯一入口 useAnchoredPosition：以光标矩形为虚拟锚点贴在下方，放不下翻到上方，
 * 跟随滚动与缩放。外壳上的定位样式带着按实际落点算出的 --linnya-popup-* 动效变量，
 * 插槽里 CustomSelect 自带的 DropdownTransition 读这些变量决定从哪个角长出来；外壳和调用方都不再另写动画，
 * 两层一起播会叠成闪一下再弹出。宽度与列表高度由调用方决定。
 */
const props = defineProps<{
  /** Tiptap Suggestion 给的光标矩形读取函数；没有时浮层不定位。 */
  readonly clientRect?: (() => DOMRect | null) | null;
}>();
const emit = defineEmits<{
  /** 点了菜单以外的地方，包括输入处的文字。 */
  dismiss: [];
}>();
defineSlots<{ default(): unknown }>();

const floating = ref<HTMLElement | null>(null);
// 挂在外壳上而不是用 CustomSelect 的 close：没有匹配时里面没有 CustomSelect，也要能点别处关掉。
onClickOutside(floating, () => emit('dismiss'));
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
</script>

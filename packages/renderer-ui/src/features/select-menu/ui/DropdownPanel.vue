<template>
  <DropdownTransition>
    <!-- 先放按 direction 推出的入场变量，调用方绑上来的定位样式（含 useAnchoredPosition 按实际落点给的变量）在后，冲突时以它为准。 -->
    <div
      v-if="show"
      ref="element"
      class="linnya-dropdown-panel"
      :class="inset && POPOVER_INSET_CLASSES[inset]"
      data-linnya-scrollbar="large"
      :style="fallbackMotion"
      v-bind="$attrs"
    >
      <slot />
    </div>
  </DropdownTransition>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import { anchoredMotionStyle } from '../../anchored-position/functions/anchoredPlacement';
import { POPOVER_INSET_CLASSES } from '../../popover';
import type { DropdownPanelProps } from '../definitions/dropdownPanel';
import DropdownTransition from './DropdownTransition.vue';
defineOptions({ inheritAttrs: false });
const props = defineProps<DropdownPanelProps>();
defineSlots<{ default(): unknown }>();
const element = ref<HTMLDivElement | null>(null);
// 自己用 CSS 摆位置的面板没有定位结果，也不知道和触发点怎么对齐（画布的搜索面板停在右上角），按 direction 从边的中点展开。
const fallbackMotion = computed(() => anchoredMotionStyle(props.direction === 'up' ? 'top' : 'bottom', 'center'));
// 动画只作用于面板；定位和关闭意图由调用方／BaseDropdown 持有。
defineExpose({ element });
</script>

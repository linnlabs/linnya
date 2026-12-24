<template>
  <component
    :is="as"
    ref="element"
    class="linnya-popover-list"
  >
    <slot />
  </component>
</template>

<script setup lang="ts">
import { ref } from 'vue';
import type { PopoverListProps } from '../definitions/popover';

/** 浮层里的一组行：只管行距和自身滚动，最大高度由调用方给。 */
withDefaults(defineProps<PopoverListProps>(), { as: 'div' });
defineSlots<{ default(): unknown }>();

const element = ref<HTMLElement | null>(null);
/** 滚动容器：键盘高亮移动时调用方要把那一行滚进来。 */
defineExpose({ element });
</script>

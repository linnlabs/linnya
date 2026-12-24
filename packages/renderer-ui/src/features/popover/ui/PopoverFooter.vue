<template>
  <div
    class="linnya-popover-footer"
    :class="[`linnya-popover-footer--${align}`, { 'linnya-popover-footer--divided': divided }]"
  >
    <slot />
  </div>
</template>

<script setup lang="ts">
import type { PopoverFooterProps } from '../definitions/popover';

/**
 * 浮层最底下的可点行或一排无底色按钮。悬停底色离浮层左、右、下沿都是 4px，
 * 文字仍与上面的内容对齐；内容档的外沿是 12px，所以整排要向外伸出 8px，由这里统一处理。
 */
withDefaults(defineProps<PopoverFooterProps>(), { align: 'start', divided: false });
defineSlots<{ default(): unknown }>();
</script>

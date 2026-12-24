<template>
  <component
    :is="as"
    class="linnya-popover-text"
    :class="`linnya-popover-text--${kind}`"
  >
    <slot />
  </component>
</template>

<script setup lang="ts">
import type { PopoverTextProps } from '../definitions/popover';

/** 浮层里的标题、小标题、说明与空状态：字号、颜色只有这四种，左右缩进随所在浮层的外沿档位。 */
withDefaults(defineProps<PopoverTextProps>(), { as: 'div' });
defineSlots<{ default(): unknown }>();
</script>

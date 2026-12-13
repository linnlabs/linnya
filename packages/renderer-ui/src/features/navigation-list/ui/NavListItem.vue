<template>
  <button
    ref="buttonRef"
    type="button"
    class="linnya-ui-nav-item"
    :class="{ 'linnya-ui-is-selected': selected }"
    :disabled="disabled"
  >
    <span
      v-if="$slots.icon"
      class="linnya-ui-nav-item__icon"
      aria-hidden="true"
    >
      <slot name="icon" />
    </span>
    <span class="linnya-ui-nav-item__label"><slot /></span>
    <span
      v-if="$slots.trailing"
      class="linnya-ui-nav-item__trailing"
    >
      <slot name="trailing" />
    </span>
  </button>
</template>

<script setup lang="ts">
import { ref } from 'vue';
import type { NavListItemProps, NavListItemSlots } from '../definitions/navList';

withDefaults(defineProps<NavListItemProps>(), {
  selected: false,
  disabled: false,
});

defineSlots<NavListItemSlots>();

const buttonRef = ref<HTMLButtonElement | null>(null);
/** 原生按钮元素：条目本身打开一个浮层菜单时，用它作锚点和外部触发器。 */
defineExpose({ element: buttonRef });
</script>

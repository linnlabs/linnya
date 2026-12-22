<!-- packages/renderer-ui/src/features/actions/ui/LinkButton.vue -->
<template>
  <button
    ref="buttonRef"
    :type="type"
    :disabled="disabled"
    :class="classes"
  >
    <span v-if="$slots.icon" class="linnya-ui-link-button__icon" aria-hidden="true">
      <slot name="icon" />
    </span>
    <span class="linnya-ui-link-button__label">
      <slot />
    </span>
    <span v-if="$slots.trailing" class="linnya-ui-link-button__trailing" aria-hidden="true">
      <slot name="trailing" />
    </span>
  </button>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import type { LinkButtonProps, LinkButtonSlots } from '../definitions/linkButton';

const props = withDefaults(defineProps<LinkButtonProps>(), {
  tone: 'inherit',
  underline: 'none',
  disabled: false,
  type: 'button',
});

defineSlots<LinkButtonSlots>();

const buttonRef = ref<HTMLButtonElement | null>(null);
defineExpose({ element: buttonRef });

const classes = computed<readonly string[]>(() => [
  'linnya-ui-link-button',
  ...(props.tone !== 'inherit' ? [`linnya-ui-link-button--tone-${props.tone}`] : []),
  ...(props.underline !== 'none' ? [`linnya-ui-link-button--underline-${props.underline}`] : []),
]);
</script>

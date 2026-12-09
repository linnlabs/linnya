<script setup lang="ts">
import { AddIcon } from '@linnya/renderer-ui/icons';

defineProps<{
  contentWidth: number;
  label: string;
}>();

const emit = defineEmits<{
  addRow: [];
}>();

function onKeydown(event: KeyboardEvent): void {
  if (event.isComposing || event.shiftKey || event.ctrlKey || event.metaKey || event.altKey) {
    return;
  }
  if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault();
    event.stopPropagation();
    emit('addRow');
  }
}
</script>

<template>
  <button
    type="button"
    class="base-grid__add-row"
    data-grid-add-row="true"
    :style="{ width: `${contentWidth}px` }"
    @mousedown.stop
    @keydown="onKeydown"
    @click="emit('addRow')"
  >
    <span class="base-grid__row-gutter" aria-hidden="true" />
    <span class="base-grid__add-row-label" data-grid-add-row-label="true">
      <AddIcon class="base-grid__add-row-icon" aria-hidden="true" />
      <span>{{ label }}</span>
    </span>
  </button>
</template>

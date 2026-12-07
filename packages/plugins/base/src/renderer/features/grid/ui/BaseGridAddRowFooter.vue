<script setup lang="ts">
import { AddIcon } from '@linnya/renderer-ui/icons';

defineProps<{
  renderedRowWidth: number;
  label: string;
}>();

const emit = defineEmits<{
  addRow: [];
}>();
</script>

<template>
  <div class="base-grid__add-row" :style="{ width: `${renderedRowWidth}px` }">
    <button
      type="button"
      class="base-grid__add-row-trigger"
      data-grid-add-row="true"
      @mousedown.stop
      @click="emit('addRow')"
    >
      <AddIcon class="base-grid__add-row-icon" aria-hidden="true" />
      <span>{{ label }}</span>
    </button>
  </div>
</template>

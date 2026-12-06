<template>
  <ToolbarButton
    :label="label"
    :disabled="disabled"
    :active="expanded || active"
    :aria-expanded="expanded"
    class="linnya-toolbar-color-button"
  >
    <ToolbarColorSymbol
      :kind="kind"
      :color="color"
    />
  </ToolbarButton>
</template>

<script setup lang="ts">
import type { ToolbarColorButtonProps } from '../definitions/toolbar';
import ToolbarButton from './ToolbarButton.vue';
import ToolbarColorSymbol from './ToolbarColorSymbol.vue';
defineProps<ToolbarColorButtonProps>();
</script>

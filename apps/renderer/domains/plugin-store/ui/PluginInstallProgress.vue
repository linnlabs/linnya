<template>
  <div
    class="plugin-store-progress"
    role="progressbar"
    :aria-label="pluginStoreMessage('pluginStore.install.progressAriaLabel', { pluginName })"
    aria-valuemin="0"
    aria-valuemax="100"
    :aria-valuenow="Math.round(ratio * 100)"
  >
    <span class="plugin-store-progress-fill" :style="{ width: `${ratio * 100}%` }" />
  </div>
</template>

<script setup lang="ts">
import { usePluginStoreLocalization } from './usePluginStoreLocalization';

defineProps<{ ratio: number; pluginName: string }>();
const { pluginStoreMessage } = usePluginStoreLocalization();
</script>

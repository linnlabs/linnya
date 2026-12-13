<template>
  <ul class="plugin-store-capability-list">
    <li v-for="item in items" :key="item.name">
      <strong>{{ item.name }}</strong>
      <span v-if="item.description">{{ item.description }}</span>
    </li>
  </ul>
</template>

<script setup lang="ts">
import type { PluginStoreDetail } from '@app/schemas';

type PluginCapabilityItem = NonNullable<PluginStoreDetail['skills']>[number];

defineProps<{ items: readonly PluginCapabilityItem[] }>();
</script>

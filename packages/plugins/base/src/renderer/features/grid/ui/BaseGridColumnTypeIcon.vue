<script setup lang="ts">
import type { BaseColumnTypeId } from '@plugin/base/shared';
import { COLUMN_TYPE_ICONS } from './columnTypeIcons';

defineProps<{
  type: BaseColumnTypeId;
}>();
</script>

<template>
  <component :is="COLUMN_TYPE_ICONS[type]" :data-column-type-icon="type" aria-hidden="true" />
</template>

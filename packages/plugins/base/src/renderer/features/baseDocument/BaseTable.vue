<script setup lang="ts">
import type { BaseRowWindowSource } from '@plugin/base/shared';

defineProps<{
  emptyText: string;
  /** 独立开发页从这里注入数据，正式空表尚无记录源。 */
  table?: {
    readonly source: BaseRowWindowSource;
    readonly containerId: string;
    readonly columnIds: readonly string[];
  };
}>();
</script>

<template>
  <section class="base-table">
    <p>{{ emptyText }}</p>
  </section>
</template>

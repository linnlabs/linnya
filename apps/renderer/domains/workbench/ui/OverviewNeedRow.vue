<template>
  <button
    type="button"
    class="workbench-need-row"
    :class="{ 'is-selected': selected }"
    :aria-current="selected ? 'true' : undefined"
    data-testid="workbench-need"
    :data-need-key="item.key"
    :data-need-kind="item.need.kind"
    @click="emit('select')"
  >
    <span class="workbench-need-row__head">
      <span class="workbench-need-row__title" :title="item.title">{{ item.title }}</span>
      <span class="workbench-need-row__wait">{{ item.shortWaitingText }}</span>
    </span>
    <span class="workbench-need-row__meta" :title="metaTitle">
      <span>{{ item.projectName }}</span>
      <template v-if="item.compactSupplement">
        <span class="workbench-sep" aria-hidden="true">·</span>
        <span>{{ item.compactSupplement }}</span>
      </template>
    </span>
  </button>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import type { OverviewNeedItem } from '../functions/overviewProjection';

const props = defineProps<{
  readonly item: OverviewNeedItem;
  readonly selected: boolean;
}>();

const emit = defineEmits<{
  select: [];
}>();

const metaTitle = computed(() => (
  props.item.compactSupplement
    ? `${props.item.projectName} · ${props.item.compactSupplement}`
    : props.item.projectName
));
</script>

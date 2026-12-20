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
    <OverviewNeedIcon :item="item" />
    <span class="workbench-need-row__body">
      <span class="workbench-need-row__head">
        <span class="workbench-need-row__title" :title="item.title">{{ item.title }}</span>
        <span class="workbench-need-row__wait">{{ item.shortWaitingText }}</span>
      </span>
      <span class="workbench-need-row__meta" :title="metaText">{{ metaText }}</span>
    </span>
  </button>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import type { OverviewNeedItem } from '../functions/overviewProjection';
import OverviewNeedIcon from './OverviewNeedIcon.vue';
import { useWorkbenchLocalization } from './useWorkbenchLocalization';

const props = defineProps<{
  readonly item: OverviewNeedItem;
  readonly selected: boolean;
}>();

const emit = defineEmits<{
  select: [];
}>();

const GROUPS = ['blocking', 'decision', 'handoff', 'review'] as const;
const { workbenchMessage } = useWorkbenchLocalization();

/** 第二行先说要做什么，再说是哪个项目；分组标题因此不必再占一行。 */
const metaText = computed(() => [
  workbenchMessage(`workbench.needs.group.${GROUPS[props.item.priorityTier]}`),
  props.item.projectName,
  props.item.compactSupplement,
].filter(Boolean).join(' · '));
</script>

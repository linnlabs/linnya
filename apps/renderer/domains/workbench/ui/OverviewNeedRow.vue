<template>
  <button
    type="button"
    class="workbench-list-row workbench-need-row"
    :aria-current="selected ? 'true' : undefined"
    data-testid="workbench-need"
    :data-overview-id="item.key"
    :data-need-key="item.key"
    :data-need-kind="item.need.kind"
    @click="emit('select')"
  >
    <OverviewNeedIcon :kind="item.need.kind" :group="item.group" />
    <span v-if="!compact && display.fields.project && display.group !== 'project'" class="workbench-need-row__project">
      <MiddleTruncateText :text="item.projectName" />
    </span>
    <span class="workbench-need-row__subject">
      <span class="workbench-need-row__title">{{ item.title }}</span>
      <span v-if="!compact && display.fields.note && item.supplement" class="workbench-need-row__note">
        {{ item.supplement }}
      </span>
    </span>
    <span
      v-if="!compact && display.fields.kind && display.group !== 'kind'"
      class="workbench-need-row__kind"
      :class="{ 'is-blocking': item.group === 'blocking' }"
    >{{ item.groupLabel }}</span>
    <span v-if="display.fields.wait" class="workbench-need-row__wait">{{ item.shortWaitingText }}</span>
  </button>
</template>

<script setup lang="ts">
import { MiddleTruncateText } from '@linnya/renderer-ui';
import type { OverviewDisplay } from '../definitions/overviewDisplay';
import type { OverviewNeedItem } from '../definitions/overviewProjection';
import OverviewNeedIcon from './OverviewNeedIcon.vue';

defineProps<{
  item: OverviewNeedItem;
  display: OverviewDisplay['needs'];
  compact: boolean;
  selected: boolean;
}>();
const emit = defineEmits<{ select: [] }>();
</script>

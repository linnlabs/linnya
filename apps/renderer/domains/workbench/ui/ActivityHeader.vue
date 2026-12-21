<template>
  <header class="workbench-activity__header">
    <IconButton
      v-if="scales"
      size="sm"
      :label="t(`workbench.previous.${scale}`)"
      :disabled="!earlier"
      data-testid="activity-prev"
      @click="emit('move', -1)"
    >
      <ChevronIcon direction="left" />
    </IconButton>
    <SimpleDatePicker
      align="start"
      :class-names="{ trigger: 'workbench-activity__date' }"
      :model-value="new Date(selected ?? today)"
      :max-date="new Date(today)"
      @update:model-value="day => day && emit('select', day.getTime())"
    >
      <template #trigger>
        <strong v-if="label.relative">{{ label.relative }}</strong>
        <time :class="{ 'is-relative': label.relative }" :data-day="range.from">{{ label.date }}</time>
        <ChevronIcon direction="down" />
      </template>
    </SimpleDatePicker>
    <IconButton
      v-if="scales"
      size="sm"
      :label="t(`workbench.next.${scale}`)"
      :disabled="range.recent"
      data-testid="activity-next"
      @click="emit('move', 1)"
    >
      <ChevronIcon direction="right" />
    </IconButton>
    <BaseButton v-if="!range.recent" variant="plain" size="sm" data-testid="activity-today" @click="emit('select', null)">
      {{ t('workbench.activity.today') }}
    </BaseButton>
    <span v-if="totals" class="workbench-activity__summary" data-testid="activity-totals" :data-linnya-tooltip="totals" data-linnya-tooltip-truncated-only>{{ totals }}</span>
    <div v-if="scales" class="workbench-segments" role="group" :aria-label="t('workbench.scale.label')">
      <button
        v-for="item in ACTIVITY_SCALES"
        :key="item"
        type="button"
        class="workbench-segments__choice"
        :aria-pressed="item === scale"
        :data-scale="item"
        @click="emit('scale', item)"
      >
        {{ t(`workbench.scale.${item}`) }}
      </button>
    </div>
  </header>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { BaseButton, IconButton, SimpleDatePicker } from '@linnya/renderer-ui';
import { ChevronIcon } from '@linnya/renderer-ui/icons';
import { ACTIVITY_SCALES, type ActivityScale } from '../definitions/overviewDisplay';
import type { ActivityRange } from '../functions/activityRange';
import { activityRangeLabel } from '../functions/activityRangeText';
import { useWorkbenchLocalization } from './useWorkbenchLocalization';

const props = defineProps<{
  range: ActivityRange;
  scale: ActivityScale;
  /** 清单一直往前读，不分长短，也不按段翻页。 */
  scales: boolean;
  selected: number | null;
  today: number;
  /** 这一段之前还有没有工作记录。 */
  earlier: boolean;
  totals: string;
}>();
const emit = defineEmits<{ move: [offset: -1 | 1]; select: [day: number | null]; scale: [scale: ActivityScale] }>();
const { currentLocale, workbenchMessage: t } = useWorkbenchLocalization();
const label = computed(() => {
  const text = activityRangeLabel(props.scales ? props.scale : 'day', props.range, props.today, currentLocale.value, t);
  return props.scales ? text : { ...text, date: t('workbench.activity.until', { date: text.date }) };
});
</script>

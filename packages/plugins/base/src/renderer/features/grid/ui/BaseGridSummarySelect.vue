<script setup lang="ts">
import type { BaseColumnStatistics, BaseStatistic } from '@plugin/base/shared';
import {
  CustomSelect,
  type CustomSelectClassNames,
  type CustomSelectOption,
} from '@linnya/renderer-ui';
import { computed } from 'vue';
import {
  defaultGridMessageTranslate,
  formatGridMessage,
  type GridTranslateFn,
} from '../definitions/gridMessages';
import type { BaseGridColumn } from '../definitions/gridTypes';
import {
  formatStatisticCellDisplay,
  getAvailableStatisticsForColumn,
  getStatisticLabel,
  type GridStatisticChoice,
} from '../functions/gridStatistics';

/**
 * 一列的统计选择器。单独成组件：横向滚动时统计行每帧都会重画，
 * 这里的属性没变就不必让每一列的下拉跟着更新。
 */
const CLASS_NAMES: CustomSelectClassNames = Object.freeze({
  trigger: 'base-grid__summary-trigger',
  arrowIcon: 'base-grid__summary-arrow',
  options: 'base-grid__summary-options',
});

const props = withDefaults(
  defineProps<{
    column: BaseGridColumn;
    statistic: BaseStatistic | null;
    stats?: BaseColumnStatistics;
    loading: boolean;
    translate?: GridTranslateFn;
  }>(),
  { stats: undefined, translate: defaultGridMessageTranslate }
);

const emit = defineEmits<{ select: [choice: GridStatisticChoice] }>();

const options = computed<readonly CustomSelectOption<GridStatisticChoice>[]>(() =>
  getAvailableStatisticsForColumn(props.column).map(choice => ({
    value: choice,
    text: getStatisticLabel(choice, props.translate),
    className: `base-grid__menu-opt--summary-${choice}`,
  }))
);

const display = computed(() =>
  props.statistic === null
    ? null
    : formatStatisticCellDisplay({
        stat: props.statistic,
        stats: props.stats,
        column: props.column,
        translate: props.translate,
      })
);

const triggerLabel = computed(() =>
  formatGridMessage(props.translate, 'base.grid.statistics.columnTriggerAria', {
    column: props.column.label,
  })
);
</script>

<template>
  <CustomSelect
    class="base-grid__summary-select"
    :class="{ 'base-grid__summary-select--loading': loading && statistic !== null }"
    :model-value="statistic ?? 'none'"
    :options="options"
    variant="minimal"
    :bordered="false"
    font-size="inherit"
    min-width="160px"
    options-motion-direction="up"
    :options-gap="8"
    enable-keyboard-nav
    show-selected-checkmark
    :trigger-aria-label="triggerLabel"
    :class-names="CLASS_NAMES"
    :data-summary-column-trigger="column.id"
    :data-summary-stat="statistic ?? 'none'"
    @update:model-value="emit('select', $event)"
  >
    <template #selected-value>
      <template v-if="display">
        <span class="base-grid__summary-label">{{ display.label }}</span>
        <span class="base-grid__summary-value" data-summary-value="true">{{
          display.valueText
        }}</span>
      </template>
      <span v-else class="base-grid__summary-placeholder">{{
        formatGridMessage(translate, 'base.grid.statistics.calculate')
      }}</span>
    </template>
  </CustomSelect>
</template>

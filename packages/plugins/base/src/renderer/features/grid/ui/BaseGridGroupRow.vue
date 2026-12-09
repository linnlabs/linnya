<script setup lang="ts">
import { IconButton, TagChip } from '@linnya/renderer-ui';
import {
  AddIcon,
  ChevronIcon,
  ClockIcon,
  ProgressCircleIcon,
  SubtractCircleIcon,
} from '@linnya/renderer-ui/icons';
import { computed } from 'vue';
import {
  defaultGridMessageTranslate,
  formatGridMessage,
  type GridMessageKey,
  type GridTranslateFn,
} from '../definitions/gridMessages';
import type { BaseGridColumn, BaseGridDateGroupUnit } from '../definitions/gridTypes';
import {
  isChoiceDisplayColumnType,
  resolveColumnChoiceDisplay,
} from '../functions/gridColumnMenu';
import {
  formatGroupHeaderPresentation,
  type GridGroupSection,
} from '../functions/gridGrouping';

const props = withDefaults(
  defineProps<{
    section: GridGroupSection;
    groupColumn: BaseGridColumn | undefined;
    dateUnit?: BaseGridDateGroupUnit;
    canAddRow?: boolean;
    addingRow?: boolean;
    flatRowIndex: number;
    rowHeight: number;
    contentWidth: number;
    physicalTop: number;
    translate?: GridTranslateFn;
  }>(),
  {
    dateUnit: undefined,
    canAddRow: false,
    addingRow: false,
    translate: defaultGridMessageTranslate,
  }
);

const emit = defineEmits<{
  toggle: [keyId: string];
  addRow: [section: GridGroupSection];
}>();

function tGrid(key: GridMessageKey, params?: Readonly<Record<string, string | number>>): string {
  return formatGridMessage(props.translate, key, params);
}

const presentation = computed(() =>
  formatGroupHeaderPresentation(
    props.section.key,
    props.groupColumn,
    props.translate,
    props.section.label,
    props.dateUnit
  )
);

const groupChoiceDisplay = computed(() =>
  props.groupColumn && isChoiceDisplayColumnType(props.groupColumn.type)
    ? resolveColumnChoiceDisplay(props.groupColumn)
    : null
);
</script>

<template>
  <div
    class="base-grid__group-row"
    role="row"
    :aria-rowindex="flatRowIndex + 2"
    :data-row-index="flatRowIndex"
    data-group-header="true"
    :data-group-key="section.keyId"
    :data-collapsed="section.collapsed ? 'true' : 'false'"
    :style="{
      height: `${rowHeight}px`,
      width: `${contentWidth}px`,
      transform: `translateY(${physicalTop}px)`,
    }"
    @click="emit('toggle', section.keyId)"
  >
    <!-- 组头也从行首留白槽之后开始：槽里不铺组头底色、不画分隔线，与数据行对齐。 -->
    <span class="base-grid__row-gutter" aria-hidden="true" />
    <div class="base-grid__group-sticky" role="gridcell" aria-colindex="1">
      <IconButton
        size="xs"
        variant="ghost"
        :label="tGrid('base.grid.group.toggleAria', { label: presentation.label })"
        :aria-expanded="section.collapsed ? 'false' : 'true'"
        data-group-toggle="true"
        @click.stop="emit('toggle', section.keyId)"
      >
        <ChevronIcon :direction="section.collapsed ? 'right' : 'down'" />
      </IconButton>

      <span
        v-if="
          groupChoiceDisplay === 'symbol_text' &&
          !presentation.isEmpty &&
          presentation.optionTokens
        "
        class="base-grid__cell-status"
        data-choice-display="symbol_text"
      >
        <span
          v-if="presentation.statusCategory"
          class="base-grid__status-graphic"
          :style="{ color: presentation.optionTokens.dot }"
          :data-status-category="presentation.statusCategory"
          aria-hidden="true"
        >
          <ProgressCircleIcon v-if="presentation.statusCategory === 'todo'" progress="empty" />
          <ProgressCircleIcon v-else-if="presentation.statusCategory === 'doing'" progress="half" />
          <ClockIcon v-else-if="presentation.statusCategory === 'review'" />
          <ProgressCircleIcon v-else-if="presentation.statusCategory === 'done'" progress="complete" />
          <SubtractCircleIcon v-else />
        </span>
        <span
          v-else
          class="base-grid__choice-dot"
          :style="{ backgroundColor: presentation.optionTokens.dot }"
          aria-hidden="true"
        />
        <span class="base-grid__group-title">{{ presentation.label }}</span>
      </span>

      <TagChip
        v-else-if="presentation.optionTokens && !presentation.isEmpty"
        :label="presentation.label"
        :background-color="presentation.optionTokens.bg"
        text-color="var(--color-text-primary)"
        data-choice-display="tag"
      />

      <span
        v-else
        class="base-grid__group-title"
        :class="{
          'base-grid__group-title--empty': presentation.isEmpty || presentation.isUnavailable,
        }"
        :data-group-unavailable="presentation.isUnavailable ? 'true' : undefined"
      >
        {{ presentation.label }}
      </span>

      <span class="base-grid__group-count" data-group-count="true">
        {{ tGrid('base.grid.group.rowCount', { count: section.count }) }}
      </span>

      <IconButton
        v-if="canAddRow"
        size="xs"
        variant="ghost"
        :disabled="addingRow"
        :label="tGrid('base.grid.group.addRowAria', { label: presentation.label })"
        data-group-add-row="true"
        :data-group-add-key="section.keyId"
        @click.stop="emit('addRow', section)"
      >
        <AddIcon />
      </IconButton>
    </div>
  </div>
</template>

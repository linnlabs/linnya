<script setup lang="ts">
import { dateStorageOf, isNumberStorageColumn } from '@plugin/base/shared';
import {
  CustomCheckbox,
  CustomNumberInput,
  CustomSelect,
  CustomTextInput,
  SimpleDatePicker,
  TimePicker,
  type CustomSelectOption,
  type CustomSelectOptionValue,
} from '@linnya/renderer-ui';
import { computed } from 'vue';
import {
  formatGridMessage,
  type GridMessageKey,
  type GridTranslateFn,
} from '../definitions/gridMessages';
import type { BaseGridColumn } from '../definitions/gridTypes';
import {
  formatCalendarDateFromDate,
  formatDateTimeDisplay,
  formatLocalIsoInstant,
  parseCalendarDateToLocalDate,
  parseDateCellInput,
  parseDateTimeCellInput,
  parseInstantToLocalDate,
  resolveOptionColorTokens,
} from '../functions/cellValueParsing';
import type { GridFilterDraftRow } from '../functions/gridFilterBuilder';

/**
 * 筛选面板里一条条件的值区：按列类型和比较方式给出对应的输入控件，每次改动都交回一条新的草稿，
 * 由筛选面板替换并决定是否提交。候选目标与负责人的读取归面板，这里只接收读好的选项。
 */
const props = defineProps<{
  draft: GridFilterDraftRow;
  column: BaseGridColumn | undefined;
  relationOptions: readonly CustomSelectOption<string>[];
  relationPlaceholder: string;
  assigneeOptions: readonly CustomSelectOption<string>[];
  assigneeLoadError: string | null;
  translate: GridTranslateFn;
}>();

// 交回的是“怎样改”而不是改好的草稿：同一拍里连着两次输入（例如区间的下限和上限）时，
// props.draft 还没重渲染，若按它拼出新草稿，后一次会把前一次覆盖掉；由面板对最新草稿套用才不丢。
const emit = defineEmits<{
  change: [update: (current: GridFilterDraftRow) => GridFilterDraftRow];
}>();

function tGrid(key: GridMessageKey, params?: Readonly<Record<string, string | number>>): string {
  return formatGridMessage(props.translate, key, params);
}

/** 货币、百分比等数字存储的列与数字列共用区间输入。 */
const isNumberColumn = computed(
  () => props.column !== undefined && isNumberStorageColumn(props.column.type)
);

const boolOptions = computed<readonly CustomSelectOption<string>[]>(() => [
  { value: 'true', text: tGrid('base.grid.checkbox.yes') },
  { value: 'false', text: tGrid('base.grid.checkbox.no') },
]);

const choiceSelectOptions = computed<readonly CustomSelectOption<string>[]>(() =>
  (props.column?.options ?? [])
    .filter((opt): opt is typeof opt & { readonly id: string } => typeof opt.id === 'string')
    .map(opt => ({ value: opt.id, text: opt.name }))
);

const assigneeKey = computed(() => {
  if (props.draft.actorKind !== 'user' && props.draft.actorKind !== 'agent') return props.draft.actorKind;
  return props.draft.actorId ? `${props.draft.actorKind}:${props.draft.actorId}` : '';
});

const relationKey = computed(() =>
  props.draft.targetId ? `${props.draft.targetKind}:${props.draft.targetId}` : ''
);

const relativeDaysModel = computed<number | ''>(() => {
  const raw = props.draft.relativeDaysText.trim();
  if (!raw) return '';
  const num = Number(raw);
  return Number.isFinite(num) ? num : '';
});

function patch(change: Partial<GridFilterDraftRow>): void {
  emit('change', current => ({ ...current, ...change }));
}

function stepRelativeDays(delta: 1 | -1): void {
  emit('change', current => {
    const parsed = Number(current.relativeDaysText.trim());
    const base = Number.isInteger(parsed) && parsed >= 1 ? parsed : 7;
    return { ...current, relativeDaysText: String(Math.max(1, base + delta)) };
  });
}

function toggleMultiOption(optionId: string): void {
  emit('change', current => ({
    ...current,
    optionIds: current.optionIds.includes(optionId)
      ? current.optionIds.filter(id => id !== optionId)
      : [...current.optionIds, optionId],
  }));
}

function setSingleOption(value: CustomSelectOptionValue): void {
  patch({ optionIds: [String(value)] });
}

function setRelationCandidate(value: CustomSelectOptionValue): void {
  const raw = String(value);
  const sep = raw.indexOf(':');
  if (sep <= 0) return;
  const kind = raw.slice(0, sep) === 'document' ? 'document' : 'record';
  patch({ targetKind: kind, targetId: raw.slice(sep + 1) });
}

function setAssigneeCandidate(value: CustomSelectOptionValue): void {
  const raw = String(value);
  if (raw === 'external') {
    patch({ actorKind: 'external', actorId: '' });
    return;
  }
  const sep = raw.indexOf(':');
  if (sep <= 0) return;
  const kind = raw.slice(0, sep) === 'agent' ? 'agent' : 'user';
  patch({ actorKind: kind, actorId: raw.slice(sep + 1) });
}

function resolveDraftDate(raw: string, isDateOnly: boolean): Date | null {
  if (isDateOnly) {
    const parsed = parseDateCellInput(raw);
    if (parsed.ok && typeof parsed.value === 'string') {
      return parseCalendarDateToLocalDate(parsed.value);
    }
    return null;
  }
  const parsed = parseDateTimeCellInput(raw);
  if (parsed.ok && typeof parsed.value === 'string') {
    return parseInstantToLocalDate(parsed.value);
  }
  return null;
}

function applyPickedDate(
  field: 'textValue' | 'minText' | 'maxText',
  picked: Date | null,
  isDateOnly: boolean
): void {
  if (!picked) return;
  if (isDateOnly) {
    patch({ [field]: formatCalendarDateFromDate(picked) });
    return;
  }
  emit('change', current => {
    const prev = resolveDraftDate(current[field], false);
    const merged = new Date(
      picked.getFullYear(),
      picked.getMonth(),
      picked.getDate(),
      prev ? prev.getHours() : 9,
      prev ? prev.getMinutes() : 0,
      0,
      0
    );
    return { ...current, [field]: formatDateTimeDisplay(formatLocalIsoInstant(merged)) };
  });
}

function applyPickedTime(field: 'textValue' | 'minText' | 'maxText', picked: Date | null): void {
  if (!picked) return;
  emit('change', current => {
    const prev = resolveDraftDate(current[field], false) ?? new Date();
    const merged = new Date(
      prev.getFullYear(),
      prev.getMonth(),
      prev.getDate(),
      picked.getHours(),
      picked.getMinutes(),
      0,
      0
    );
    return { ...current, [field]: formatDateTimeDisplay(formatLocalIsoInstant(merged)) };
  });
}
</script>

<template>
  <div class="base-grid-toolbar__filter-val" data-filter-row-value="true">
    <!-- 相对日期滚动天数：未来 N 天内 / 过去 N 天内 -->
    <div
      v-if="draft.kind === 'relative:next_days' || draft.kind === 'relative:past_days'"
      class="base-grid-toolbar__filter-rel-days"
      data-filter-relative-days-wrap="true"
    >
      <CustomNumberInput
        :model-value="relativeDaysModel"
        :min="1"
        :step="1"
        :input-width="76"
        :show-spin-buttons="true"
        :aria-label="tGrid('base.grid.filter.rel.daysAria')"
        data-filter-relative-days="true"
        @update:model-value="patch({ relativeDaysText: String($event) })"
        @step-up="stepRelativeDays(1)"
        @step-down="stepRelativeDays(-1)"
      />
      <span class="base-grid-toolbar__filter-rel-unit">
        {{ tGrid('base.grid.filter.rel.daysUnit') }}
      </span>
    </div>

    <!-- 勾选列 -->
    <CustomSelect
      v-else-if="column?.type === 'checkbox'"
      :model-value="draft.boolValue ? 'true' : 'false'"
      :options="boolOptions"
      use-portal-to-body
      @update:model-value="patch({ boolValue: String($event) === 'true' })"
    />

    <!-- 单选 / 状态：equals -->
    <CustomSelect
      v-else-if="
        (column?.type === 'select' || column?.type === 'status') && draft.kind === 'equals'
      "
      :model-value="draft.optionIds[0] ?? ''"
      :options="choiceSelectOptions"
      :placeholder="tGrid('base.grid.filter.selectOptionsPlaceholder')"
      use-portal-to-body
      @update:model-value="setSingleOption($event)"
    />

    <!-- 单选 / 状态 / 多选：any_of / none_of -->
    <div
      v-else-if="draft.kind === 'any_of' || draft.kind === 'none_of'"
      class="base-grid-toolbar__filter-options"
      data-filter-multi-options="true"
    >
      <label
        v-for="opt in column?.options ?? []"
        :key="opt.id ?? opt.name"
        class="base-grid-toolbar__filter-option-pill"
        :data-filter-option-id="opt.id"
      >
        <CustomCheckbox
          :model-value="Boolean(opt.id && draft.optionIds.includes(opt.id))"
          @update:model-value="opt.id && toggleMultiOption(opt.id)"
        />
        <span
          class="base-grid-toolbar__filter-option-dot"
          :style="{ backgroundColor: resolveOptionColorTokens(opt.color).dot }"
          aria-hidden="true"
        />
        <span class="base-grid-toolbar__filter-option-name">{{ opt.name }}</span>
      </label>
    </div>

    <!-- 关系列：references -->
    <CustomSelect
      v-else-if="draft.kind === 'references'"
      :model-value="relationKey"
      :options="relationOptions"
      :placeholder="relationPlaceholder"
      :disabled="!relationOptions.length"
      use-portal-to-body
      data-filter-relation-select="true"
      @update:model-value="setRelationCandidate($event)"
    />

    <!-- 负责人列：actor_is -->
    <CustomSelect
      v-else-if="draft.kind === 'actor_is'"
      :model-value="assigneeKey"
      :options="assigneeOptions"
      :placeholder="
        assigneeKey
          ? tGrid('base.grid.filter.assigneeUnavailable')
          : assigneeOptions.length
            ? tGrid('base.grid.filter.selectAssigneePlaceholder')
            : (assigneeLoadError ?? tGrid('base.grid.assignee.empty'))
      "
      :disabled="!assigneeOptions.length"
      use-portal-to-body
      data-filter-assignee-select="true"
      @update:model-value="setAssigneeCandidate($event)"
    />

    <!-- 日期列：单值与区间 -->
    <div
      v-else-if="dateStorageOf(column?.type) === 'date' && draft.kind === 'between'"
      class="base-grid-toolbar__filter-range"
    >
      <div class="base-grid-toolbar__filter-date-cell">
        <CustomTextInput
          class="base-grid-toolbar__filter-input"
          control-class="base-table-text-control"
          :model-value="draft.minText"
          :placeholder="tGrid('base.grid.date.placeholder')"
          data-filter-min-input="true"
          @update:model-value="patch({ minText: $event })"
        />
        <SimpleDatePicker
          :model-value="resolveDraftDate(draft.minText, true)"
          @update:model-value="applyPickedDate('minText', $event, true)"
        />
      </div>
      <span class="base-grid-toolbar__filter-tilde" aria-hidden="true">~</span>
      <div class="base-grid-toolbar__filter-date-cell">
        <CustomTextInput
          class="base-grid-toolbar__filter-input"
          control-class="base-table-text-control"
          :model-value="draft.maxText"
          :placeholder="tGrid('base.grid.date.placeholder')"
          data-filter-max-input="true"
          @update:model-value="patch({ maxText: $event })"
        />
        <SimpleDatePicker
          :model-value="resolveDraftDate(draft.maxText, true)"
          @update:model-value="applyPickedDate('maxText', $event, true)"
        />
      </div>
    </div>
    <div v-else-if="dateStorageOf(column?.type) === 'date'" class="base-grid-toolbar__filter-date-cell">
      <CustomTextInput
        class="base-grid-toolbar__filter-input"
        control-class="base-table-text-control"
        :model-value="draft.textValue"
        :placeholder="tGrid('base.grid.date.placeholder')"
        data-filter-value-input="true"
        @update:model-value="patch({ textValue: $event })"
      />
      <SimpleDatePicker
        :model-value="resolveDraftDate(draft.textValue, true)"
        @update:model-value="applyPickedDate('textValue', $event, true)"
      />
    </div>

    <!-- 日期时间 / 周期列：单值与区间 -->
    <div
      v-else-if="dateStorageOf(column?.type) === 'datetime' && draft.kind === 'between'"
      class="base-grid-toolbar__filter-range base-grid-toolbar__filter-range--stacked"
    >
      <div class="base-grid-toolbar__filter-date-cell">
        <CustomTextInput
          class="base-grid-toolbar__filter-input"
          control-class="base-table-text-control"
          :model-value="draft.minText"
          :placeholder="tGrid('base.grid.datetime.placeholder')"
          data-filter-min-input="true"
          @update:model-value="patch({ minText: $event })"
        />
        <SimpleDatePicker
          :model-value="resolveDraftDate(draft.minText, false)"
          @update:model-value="applyPickedDate('minText', $event, false)"
        />
        <TimePicker
          :model-value="resolveDraftDate(draft.minText, false)"
          :aria-label="tGrid('base.grid.datetime.timeLabel')"
          @update:model-value="applyPickedTime('minText', $event)"
        />
      </div>
      <div class="base-grid-toolbar__filter-date-cell">
        <CustomTextInput
          class="base-grid-toolbar__filter-input"
          control-class="base-table-text-control"
          :model-value="draft.maxText"
          :placeholder="tGrid('base.grid.datetime.placeholder')"
          data-filter-max-input="true"
          @update:model-value="patch({ maxText: $event })"
        />
        <SimpleDatePicker
          :model-value="resolveDraftDate(draft.maxText, false)"
          @update:model-value="applyPickedDate('maxText', $event, false)"
        />
        <TimePicker
          :model-value="resolveDraftDate(draft.maxText, false)"
          :aria-label="tGrid('base.grid.datetime.timeLabel')"
          @update:model-value="applyPickedTime('maxText', $event)"
        />
      </div>
    </div>
    <div
      v-else-if="dateStorageOf(column?.type) === 'datetime' || column?.type === 'recurrence'"
      class="base-grid-toolbar__filter-date-cell"
    >
      <CustomTextInput
        class="base-grid-toolbar__filter-input"
        control-class="base-table-text-control"
        :model-value="draft.textValue"
        :placeholder="tGrid('base.grid.datetime.placeholder')"
        data-filter-value-input="true"
        @update:model-value="patch({ textValue: $event })"
      />
      <SimpleDatePicker
        :model-value="resolveDraftDate(draft.textValue, false)"
        @update:model-value="applyPickedDate('textValue', $event, false)"
      />
      <TimePicker
        :model-value="resolveDraftDate(draft.textValue, false)"
        :aria-label="tGrid('base.grid.datetime.timeLabel')"
        @update:model-value="applyPickedTime('textValue', $event)"
      />
    </div>

    <!-- 数字区间 -->
    <div
      v-else-if="isNumberColumn && draft.kind === 'between'"
      class="base-grid-toolbar__filter-range"
    >
      <CustomTextInput
        class="base-grid-toolbar__filter-input"
        control-class="base-table-text-control"
        :model-value="draft.minText"
        :placeholder="tGrid('base.grid.filter.minPlaceholder')"
        data-filter-min-input="true"
        @update:model-value="patch({ minText: $event })"
      />
      <span class="base-grid-toolbar__filter-tilde" aria-hidden="true">~</span>
      <CustomTextInput
        class="base-grid-toolbar__filter-input"
        control-class="base-table-text-control"
        :model-value="draft.maxText"
        :placeholder="tGrid('base.grid.filter.maxPlaceholder')"
        data-filter-max-input="true"
        @update:model-value="patch({ maxText: $event })"
      />
    </div>

    <!-- 文本 / 网址 / 数字单值 -->
    <CustomTextInput
      v-else
      control-class="base-table-text-control"
      :model-value="draft.textValue"
      :placeholder="tGrid('base.grid.filter.valuePlaceholder')"
      data-filter-value-input="true"
      @update:model-value="patch({ textValue: $event })"
    />
  </div>
</template>

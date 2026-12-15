<script setup lang="ts">
import type { JsonValue } from '@app/schemas';
import {
  BaseButton,
  CustomCheckbox,
  CustomTextInput,
  MonthCalendar,
  TimePicker,
} from '@linnya/renderer-ui';
import {
  AddIcon,
  CheckmarkIcon,
  ClockIcon,
  ProgressCircleIcon,
  SearchIcon,
  SubtractCircleIcon,
} from '@linnya/renderer-ui/icons';
import type { BaseColumnOption } from '@plugin/base/shared';
import { computed, nextTick, onMounted, ref, watch } from 'vue';
import {
  defaultGridMessageTranslate,
  formatGridMessage,
  type GridMessageKey,
  type GridTranslateFn,
} from '../../definitions/gridMessages';
import type { GridEditCommitReason, GridEditSession } from '../../functions/cellEditors';
import {
  formatCalendarDateFromDate,
  formatDateTimeDisplay,
  formatLocalIsoInstant,
  parseCalendarDateToLocalDate,
  parseDateCellInput,
  parseDateTimeCellInput,
  parseInstantToLocalDate,
  resolveOptionColorTokens,
} from '../../functions/cellValueParsing';
import {
  OPTION_CATEGORY_LABEL_KEYS,
  hasMatchingOptionName,
  pickNextOptionColor,
  type GridOptionCategory,
} from '../../functions/gridColumnMenu';

const STATUS_CATEGORY_ORDER: readonly GridOptionCategory[] = [
  'todo',
  'doing',
  'review',
  'done',
  'canceled',
];

const props = withDefaults(
  defineProps<{
    session: GridEditSession;
    canCreateOption?: boolean;
    creatingOption?: boolean;
    translate?: GridTranslateFn;
  }>(),
  {
    canCreateOption: false,
    creatingOption: false,
    translate: defaultGridMessageTranslate,
  }
);

const emit = defineEmits<{
  'update:draft': [value: string];
  'update:draftValue': [value: JsonValue];
  'update:filterQuery': [value: string];
  commit: [reason: GridEditCommitReason];
  commitValue: [value: JsonValue, reason: GridEditCommitReason];
  createOption: [name: string];
  cancel: [];
}>();

function tGrid(key: GridMessageKey, params?: Readonly<Record<string, string | number>>): string {
  return formatGridMessage(props.translate, key, params);
}

const searchInputRef = ref<{ focus: () => void } | null>(null);
const dateInputRef = ref<{ focus: () => void } | null>(null);
const highlightedIndex = ref(0);

const isChoiceMode = computed(
  () =>
    props.session.columnType === 'select' ||
    props.session.columnType === 'multi_select' ||
    props.session.columnType === 'status'
);

const isDateMode = computed(
  () => props.session.columnType === 'date' || props.session.columnType === 'datetime'
);

const allOptions = computed<readonly BaseColumnOption[]>(
  () => props.session.column?.options ?? []
);

const filteredOptions = computed(() => {
  const query = props.session.filterQuery.trim().toLowerCase();
  const base = allOptions.value.filter(opt => Boolean(opt.id));
  if (!query) return base;
  return base.filter(opt => opt.name.toLowerCase().includes(query));
});

const statusGroupedOptions = computed(() => {
  const flat = filteredOptions.value;
  if (props.session.columnType !== 'status' || props.session.filterQuery.trim().length > 0) {
    return [{ key: 'all', heading: '', items: flat.map((option, flatIndex) => ({ option, flatIndex })) }];
  }
  const buckets: Array<{
    readonly category: GridOptionCategory;
    readonly matched: readonly BaseColumnOption[];
  }> = [];
  for (const category of STATUS_CATEGORY_ORDER) {
    const matched = flat.filter(opt => (opt.category ?? 'todo') === category);
    if (matched.length === 0) continue;
    buckets.push({ category, matched });
  }
  // 只有存在同一状态类别包含多个选项时才显示分组标题，避免每个单选项上方重复一行同名组头。
  const showHeadings = buckets.some(bucket => bucket.matched.length > 1);
  const groups: Array<{
    readonly key: string;
    readonly heading: string;
    readonly items: Array<{ readonly option: BaseColumnOption; readonly flatIndex: number }>;
  }> = [];
  let flatIndex = 0;
  for (const bucket of buckets) {
    groups.push({
      key: bucket.category,
      heading: showHeadings ? tGrid(OPTION_CATEGORY_LABEL_KEYS[bucket.category]) : '',
      items: bucket.matched.map(option => ({ option, flatIndex: flatIndex++ })),
    });
  }
  return groups;
});

const flatOrderedOptions = computed(() =>
  statusGroupedOptions.value.flatMap(group => group.items.map(item => item.option))
);

const creatableOptionName = computed<string | null>(() => {
  if (!props.canCreateOption || props.session.column?.readonly) return null;
  const trimmed = props.session.filterQuery.trim();
  if (!trimmed) return null;
  if (hasMatchingOptionName(allOptions.value, trimmed)) return null;
  return trimmed;
});

const nextCreatedColorTokens = computed(() =>
  resolveOptionColorTokens(pickNextOptionColor(allOptions.value.map(opt => opt.color)))
);

const totalNavigableCount = computed(
  () => flatOrderedOptions.value.length + (creatableOptionName.value ? 1 : 0)
);

const isBusy = computed(() => props.session.submitting || props.creatingOption);

const selectedMultiIds = computed<readonly string[]>(() =>
  Array.isArray(props.session.draftValue)
    ? props.session.draftValue.filter((id): id is string => typeof id === 'string')
    : []
);

watch([flatOrderedOptions, creatableOptionName], ([nextOptions, creatable]) => {
  const total = nextOptions.length + (creatable ? 1 : 0);
  if (total === 0) {
    highlightedIndex.value = 0;
  } else if (highlightedIndex.value >= total) {
    highlightedIndex.value = Math.max(0, total - 1);
  }
});

// ---------- 日期与日期时间草稿与共享控件同步 ----------
const currentCalendarDate = computed<Date | null>(() => {
  if (props.session.columnType === 'date') {
    const parsed = parseDateCellInput(props.session.draft);
    if (parsed.ok && typeof parsed.value === 'string') {
      return parseCalendarDateToLocalDate(parsed.value);
    }
    return typeof props.session.draftValue === 'string'
      ? parseCalendarDateToLocalDate(props.session.draftValue)
      : null;
  }
  const parsed = parseDateTimeCellInput(props.session.draft);
  if (parsed.ok && typeof parsed.value === 'string') {
    return parseInstantToLocalDate(parsed.value);
  }
  return typeof props.session.draftValue === 'string'
    ? parseInstantToLocalDate(props.session.draftValue)
    : null;
});

function isOptionSelected(id: string | undefined): boolean {
  if (!id) return false;
  if (props.session.columnType === 'multi_select') {
    return selectedMultiIds.value.includes(id);
  }
  return props.session.draftValue === id;
}

function selectOption(option: BaseColumnOption, reason: GridEditCommitReason = 'enter'): void {
  if (!option.id || isBusy.value) return;
  if (props.session.columnType === 'multi_select') {
    const current = selectedMultiIds.value;
    const next = current.includes(option.id)
      ? current.filter(id => id !== option.id)
      : [...current, option.id];
    emit('update:draftValue', next.length > 0 ? next : null);
    return;
  }
  emit('commitValue', option.id, reason);
}

function triggerCreateOption(): void {
  const name = creatableOptionName.value;
  if (!name || isBusy.value) return;
  emit('createOption', name);
}

function clearSelectionValue(): void {
  if (isBusy.value) return;
  emit('commitValue', null, 'enter');
}

function onChoiceKeydown(event: KeyboardEvent): void {
  if (event.isComposing) return;
  const list = flatOrderedOptions.value;
  const total = totalNavigableCount.value;
  if (event.key === 'ArrowDown') {
    event.preventDefault();
    if (total > 0) highlightedIndex.value = (highlightedIndex.value + 1) % total;
    return;
  }
  if (event.key === 'ArrowUp') {
    event.preventDefault();
    if (total > 0) {
      highlightedIndex.value = (highlightedIndex.value - 1 + total) % total;
    }
    return;
  }
  if (event.key === 'Enter') {
    event.preventDefault();
    if (
      creatableOptionName.value &&
      !(props.session.columnType === 'multi_select' && (event.metaKey || event.ctrlKey)) &&
      (list.length === 0 || highlightedIndex.value === list.length)
    ) {
      triggerCreateOption();
      return;
    }
    if (props.session.columnType === 'multi_select') {
      if (event.metaKey || event.ctrlKey || list.length === 0) {
        emit('commit', 'enter');
        return;
      }
      const target = list[highlightedIndex.value];
      if (target) selectOption(target);
      return;
    }
    const target = list[highlightedIndex.value];
    if (target) selectOption(target, 'enter');
    return;
  }
  if (event.key === 'Tab') {
    event.preventDefault();
    emit('commit', event.shiftKey ? 'shiftTab' : 'tab');
    return;
  }
  if (event.key === 'Escape') {
    event.preventDefault();
    emit('cancel');
  }
}

function onCalendarSelect(date: Date): void {
  if (props.session.submitting) return;
  if (props.session.columnType === 'date') {
    const formatted = formatCalendarDateFromDate(date);
    emit('update:draft', formatted);
    emit('commitValue', formatted, 'enter');
    return;
  }
  const base = currentCalendarDate.value ?? new Date();
  const merged = new Date(
    date.getFullYear(),
    date.getMonth(),
    date.getDate(),
    base.getHours(),
    base.getMinutes(),
    0
  );
  const iso = formatLocalIsoInstant(merged);
  emit('update:draft', formatDateTimeDisplay(iso));
  emit('update:draftValue', iso);
}

function onTimeSelect(nextDate: Date | null): void {
  if (!nextDate || props.session.submitting) return;
  const base = currentCalendarDate.value ?? new Date();
  const merged = new Date(
    base.getFullYear(),
    base.getMonth(),
    base.getDate(),
    nextDate.getHours(),
    nextDate.getMinutes(),
    0
  );
  const iso = formatLocalIsoInstant(merged);
  emit('update:draft', formatDateTimeDisplay(iso));
  emit('update:draftValue', iso);
}

function pickToday(): void {
  const now = new Date();
  if (props.session.columnType === 'date') {
    const formatted = formatCalendarDateFromDate(now);
    emit('update:draft', formatted);
    emit('commitValue', formatted, 'enter');
    return;
  }
  const iso = formatLocalIsoInstant(now);
  emit('update:draft', formatDateTimeDisplay(iso));
  emit('update:draftValue', iso);
}

function onDateInputKeydown(event: KeyboardEvent): void {
  if (event.isComposing) return;
  if (event.key === 'Enter') {
    event.preventDefault();
    emit('commit', 'enter');
    return;
  }
  if (event.key === 'Tab') {
    event.preventDefault();
    emit('commit', event.shiftKey ? 'shiftTab' : 'tab');
    return;
  }
  if (event.key === 'Escape') {
    event.preventDefault();
    emit('cancel');
  }
}

onMounted(() => {
  void nextTick(() => {
    if (isChoiceMode.value) searchInputRef.value?.focus();
    else if (isDateMode.value) dateInputRef.value?.focus();
  });
});
</script>

<template>
  <!-- 单选 / 多选 / 状态编辑器 -->
  <div
    v-if="isChoiceMode"
    class="base-grid__popover-body"
    :data-editor-type="session.columnType"
    @keydown="onChoiceKeydown"
  >
    <CustomTextInput
      control-class="base-table-text-control"
      ref="searchInputRef"
      type="search"
      size="compact"
      :model-value="session.filterQuery"
      :placeholder="tGrid('base.grid.choice.searchPlaceholder')"
      :aria-label="tGrid('base.grid.choice.searchPlaceholder')"
      :disabled="isBusy"
      data-choice-search="true"
      @update:model-value="emit('update:filterQuery', $event)"
    >
      <template #icon><SearchIcon /></template>
    </CustomTextInput>

    <div v-if="flatOrderedOptions.length === 0 && !creatableOptionName" class="base-grid__popover-empty">
      {{ tGrid('base.grid.choice.empty') }}
    </div>

    <div
      v-else
      class="base-grid__choice-scroll"
      role="listbox"
      :aria-multiselectable="session.columnType === 'multi_select' ? 'true' : undefined"
      data-linnya-scrollbar="small"
    >
      <template v-for="group in statusGroupedOptions" :key="group.key">
        <div v-if="group.heading" class="base-grid__picker-group-title" role="presentation">
          {{ group.heading }}
        </div>
        <div v-if="group.items.length > 0" class="base-grid__picker-list">
          <button
            v-for="entry in group.items"
            :key="entry.option.id"
            type="button"
            role="option"
            class="base-grid__picker-option"
            :class="{
              'base-grid__picker-option--highlighted': entry.flatIndex === highlightedIndex,
              'base-grid__picker-option--selected': isOptionSelected(entry.option.id),
            }"
            :aria-selected="isOptionSelected(entry.option.id) ? 'true' : 'false'"
            :data-option-id="entry.option.id"
            @mouseenter="highlightedIndex = entry.flatIndex"
            @mousedown.prevent
            @click="selectOption(entry.option)"
          >
            <span class="base-grid__picker-option-icon" aria-hidden="true">
              <span
                v-if="session.columnType === 'status'"
                class="base-grid__status-graphic"
                :style="{ color: resolveOptionColorTokens(entry.option.color).dot }"
              >
                <ProgressCircleIcon
                  v-if="(entry.option.category ?? 'todo') === 'todo'"
                  progress="empty"
                />
                <ProgressCircleIcon v-else-if="entry.option.category === 'doing'" progress="half" />
                <ClockIcon v-else-if="entry.option.category === 'review'" />
                <ProgressCircleIcon
                  v-else-if="entry.option.category === 'done'"
                  progress="complete"
                />
                <SubtractCircleIcon v-else />
              </span>
              <span
                v-else-if="session.columnType === 'multi_select'"
                class="base-grid__choice-check"
              >
                <CustomCheckbox :model-value="isOptionSelected(entry.option.id)" />
              </span>
              <span
                v-else
                class="base-grid__option-dot"
                :style="{ backgroundColor: resolveOptionColorTokens(entry.option.color).dot }"
              />
            </span>
            <span class="base-grid__picker-option-label">{{ entry.option.name }}</span>
            <span
              v-if="session.columnType !== 'multi_select'"
              class="base-grid__picker-option-check"
              aria-hidden="true"
            >
              <CheckmarkIcon v-if="isOptionSelected(entry.option.id)" />
            </span>
          </button>
        </div>
      </template>

      <div
        v-if="creatableOptionName"
        class="base-grid__choice-create-section"
        :class="{ 'base-grid__choice-create-section--solo': flatOrderedOptions.length === 0 }"
      >
        <div class="base-grid__picker-list">
          <button
            type="button"
            role="option"
            class="base-grid__picker-option"
            :class="{
              'base-grid__picker-option--highlighted':
                highlightedIndex === flatOrderedOptions.length,
            }"
            :disabled="isBusy"
            aria-selected="false"
            data-choice-create-option="true"
            @mouseenter="highlightedIndex = flatOrderedOptions.length"
            @mousedown.prevent
            @click="triggerCreateOption"
          >
            <span class="base-grid__picker-option-icon" aria-hidden="true">
              <AddIcon />
            </span>
            <span class="base-grid__choice-create-label">
              <span
                class="base-grid__option-dot"
                :style="{ backgroundColor: nextCreatedColorTokens.dot }"
                aria-hidden="true"
              />
              <span class="base-grid__picker-option-label">
                {{
                  tGrid(
                    creatingOption
                      ? 'base.grid.choice.creatingOption'
                      : 'base.grid.choice.createOption',
                    { name: creatableOptionName }
                  )
                }}
              </span>
            </span>
          </button>
        </div>
      </div>
    </div>

    <div class="base-grid__popover-footer">
      <BaseButton variant="plain" size="sm" :disabled="isBusy" @click="clearSelectionValue">
        {{ tGrid('base.grid.choice.clear') }}
      </BaseButton>
      <BaseButton
        v-if="session.columnType === 'multi_select'"
        variant="plain"
        tone="accent"
        size="sm"
        :disabled="isBusy"
        data-popover-confirm="true"
        @click="emit('commit', 'enter')"
      >
        {{ tGrid('base.grid.action.done') }}
      </BaseButton>
    </div>
  </div>

  <!-- 日期与日期时间编辑器（复用共享 MonthCalendar 与 TimePicker） -->
  <div
    v-else-if="isDateMode"
    class="base-grid__popover-body"
    :data-editor-type="session.columnType"
  >
    <CustomTextInput
      control-class="base-table-text-control"
      ref="dateInputRef"
      size="compact"
      :model-value="session.draft"
      :placeholder="
        session.columnType === 'datetime'
          ? tGrid('base.grid.datetime.placeholder')
          : tGrid('base.grid.date.placeholder')
      "
      :disabled="session.submitting"
      data-date-input="true"
      @update:model-value="emit('update:draft', $event)"
      @keydown="onDateInputKeydown"
    />

    <MonthCalendar :model-value="currentCalendarDate" @update:model-value="onCalendarSelect" />

    <div v-if="session.columnType === 'datetime'" class="base-grid__datetime-row">
      <span class="base-grid__datetime-label">{{ tGrid('base.grid.datetime.timeLabel') }}</span>
      <TimePicker
        :model-value="currentCalendarDate"
        :aria-label="tGrid('base.grid.datetime.timeLabel')"
        @update:model-value="onTimeSelect"
      />
    </div>

    <div class="base-grid__popover-footer">
      <div class="base-grid__popover-footer-left">
        <BaseButton variant="plain" size="sm" :disabled="session.submitting" @click="pickToday">
          {{ tGrid('base.grid.date.today') }}
        </BaseButton>
        <BaseButton variant="plain" size="sm" :disabled="session.submitting" @click="clearSelectionValue">
          {{ tGrid('base.grid.date.clear') }}
        </BaseButton>
      </div>
      <BaseButton
        variant="plain"
        tone="accent"
        size="sm"
        :disabled="session.submitting"
        data-popover-confirm="true"
        @click="emit('commit', 'enter')"
      >
        {{ tGrid('base.grid.action.done') }}
      </BaseButton>
    </div>
  </div>
</template>

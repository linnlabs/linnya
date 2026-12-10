<script setup lang="ts">
import {
  BaseButton,
  CustomTextInput,
  DropdownPanel,
  MonthCalendar,
  TimePicker,
  containsWithControlledPopups,
  rendererUiOverlayLayer,
  useAnchoredPosition,
  useEscapeLayer,
} from '@linnya/renderer-ui';
import { computed, nextTick, onBeforeUnmount, onMounted, ref, type CSSProperties } from 'vue';
import {
  defaultGridMessageTranslate,
  formatGridMessage,
  resolveGridText,
  type GridMessageKey,
  type GridTranslateFn,
} from '../definitions/gridMessages';
import type { BaseGridColumn } from '../definitions/gridTypes';
import {
  formatDateTimeDisplay,
  formatLocalIsoInstant,
  parseDateTimeCellInput,
  parseInstantToLocalDate,
} from '../functions/cellValueParsing';
import { getComparisonMessageKey } from '../functions/gridViewQuery';

const props = withDefaults(
  defineProps<{
    anchorEl: HTMLElement;
    column: BaseGridColumn;
    kind: 'lt' | 'gt';
    initialTimestampMs?: number | null;
    translate?: GridTranslateFn;
  }>(),
  {
    initialTimestampMs: null,
    translate: defaultGridMessageTranslate,
  }
);

const emit = defineEmits<{
  confirm: [timestampMs: number];
  close: [];
}>();

function tGrid(key: GridMessageKey, params?: Readonly<Record<string, string | number>>): string {
  return formatGridMessage(props.translate, key, params);
}

const seedDate =
  props.initialTimestampMs !== null && Number.isFinite(props.initialTimestampMs)
    ? new Date(props.initialTimestampMs)
    : new Date();
seedDate.setSeconds(0, 0);

const draft = ref(formatDateTimeDisplay(formatLocalIsoInstant(seedDate)));
const panelRef = ref<{ element: HTMLDivElement | null } | null>(null);
const inputRef = ref<{ focus: () => void } | null>(null);
const floatingEl = computed(() => panelRef.value?.element ?? null);
const anchorRef = computed(() => props.anchorEl);

const { style: anchoredStyle } = useAnchoredPosition({
  open: computed(() => true),
  anchor: anchorRef,
  floating: floatingEl,
  placement: computed(() => ({
    side: 'bottom' as const,
    align: 'start' as const,
    gap: 8,
    viewportMargin: 8,
  })),
});

const panelStyle = computed<CSSProperties>(() => ({
  ...anchoredStyle.value,
  zIndex: rendererUiOverlayLayer('popover'),
}));

const parsedResult = computed(() => parseDateTimeCellInput(draft.value));
const parsedTimestampMs = computed<number | null>(() => {
  if (!parsedResult.value.ok || typeof parsedResult.value.value !== 'string') return null;
  const date = parseInstantToLocalDate(parsedResult.value.value);
  return date ? date.getTime() : null;
});

const currentCalendarDate = computed<Date>(() => {
  if (parsedTimestampMs.value !== null) {
    return new Date(parsedTimestampMs.value);
  }
  return new Date(seedDate.getTime());
});

const headingText = computed(() => {
  const op = resolveGridText(props.translate, getComparisonMessageKey(props.kind, props.column.type));
  return `${props.column.label} · ${op}`;
});

function onCalendarSelect(date: Date): void {
  const prev = currentCalendarDate.value;
  const merged = new Date(
    date.getFullYear(),
    date.getMonth(),
    date.getDate(),
    prev.getHours(),
    prev.getMinutes(),
    0,
    0
  );
  draft.value = formatDateTimeDisplay(formatLocalIsoInstant(merged));
}

function onTimeSelect(date: Date | null): void {
  if (!date) return;
  const prev = currentCalendarDate.value;
  const merged = new Date(
    prev.getFullYear(),
    prev.getMonth(),
    prev.getDate(),
    date.getHours(),
    date.getMinutes(),
    0,
    0
  );
  draft.value = formatDateTimeDisplay(formatLocalIsoInstant(merged));
}

function pickNow(): void {
  const now = new Date();
  now.setSeconds(0, 0);
  draft.value = formatDateTimeDisplay(formatLocalIsoInstant(now));
}

function handleConfirm(): void {
  if (parsedTimestampMs.value === null) return;
  emit('confirm', parsedTimestampMs.value);
}

function onInputKeydown(event: KeyboardEvent): void {
  if (event.isComposing) return;
  if (event.key === 'Enter') {
    event.preventDefault();
    handleConfirm();
  }
}

function onDocumentMouseDown(event: MouseEvent): void {
  const target = event.target instanceof Node ? event.target : null;
  if (!target) return;
  if (props.anchorEl.contains(target)) return;
  if (floatingEl.value && containsWithControlledPopups(floatingEl.value, target)) return;
  emit('close');
}

onMounted(() => {
  document.addEventListener('mousedown', onDocumentMouseDown, true);
  void nextTick(() => {
    inputRef.value?.focus();
  });
});

onBeforeUnmount(() => {
  document.removeEventListener('mousedown', onDocumentMouseDown, true);
});

useEscapeLayer({
  active: computed(() => true),
  onEscape: () => emit('close'),
});
</script>

<template>
  <Teleport to="body">
    <DropdownPanel
      ref="panelRef"
      :show="true"
      direction="down"
      class="base-grid-toolbar__popover base-grid-toolbar__popover--datetime"
      :style="panelStyle"
      data-toolbar-popover="recurrence-datetime"
      :data-recurrence-filter-op="kind"
    >
      <div class="base-grid-toolbar__datetime-title">{{ headingText }}</div>
      <CustomTextInput
        control-class="base-table-text-control"
        ref="inputRef"
        size="compact"
        :model-value="draft"
        :placeholder="tGrid('base.grid.datetime.placeholder')"
        data-toolbar-datetime-input="true"
        @update:model-value="draft = $event"
        @keydown="onInputKeydown"
      />
      <MonthCalendar :model-value="currentCalendarDate" @update:model-value="onCalendarSelect" />
      <div class="base-grid__datetime-row">
        <span class="base-grid__datetime-label">{{ tGrid('base.grid.datetime.timeLabel') }}</span>
        <TimePicker
          :model-value="currentCalendarDate"
          :aria-label="tGrid('base.grid.datetime.timeLabel')"
          @update:model-value="onTimeSelect"
        />
      </div>
      <div class="base-grid-toolbar__popover-foot">
        <BaseButton size="sm" variant="plain" data-toolbar-datetime-today="true" @click="pickNow">
          {{ tGrid('base.grid.date.today') }}
        </BaseButton>
        <div class="base-grid-toolbar__datetime-actions">
          <BaseButton size="sm" variant="plain" @click="emit('close')">
            {{ tGrid('base.grid.action.cancel') }}
          </BaseButton>
          <BaseButton
            size="sm"
            variant="plain"
            tone="accent"
            :disabled="parsedTimestampMs === null"
            data-toolbar-datetime-confirm="true"
            @click="handleConfirm"
          >
            {{ tGrid('base.grid.action.done') }}
          </BaseButton>
        </div>
      </div>
    </DropdownPanel>
  </Teleport>
</template>

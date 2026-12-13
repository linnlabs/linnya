<!--
  周期的编辑行：选重复方式与钟点，以及随方式出现的间隔、星期、几号或自定义写法。
  组件是多根节点，直接排进调用方的纵向布局里（行距由调用方决定），所以不包外层元素；
  一次性的日子、下次运行和校验都归调用方。
-->
<template>
  <div class="linnya-ui-recurrence__row">
    <CustomSelect
      class="linnya-ui-recurrence__select"
      use-portal-to-body
      :model-value="modelValue.kind"
      :options="kindOptions"
      :trigger-aria-label="sharedComponentMessage('shared.recurrence.repeat')"
      @update:model-value="kind => patch({ kind })"
    />
    <TimePicker
      v-if="hasTimeOfDay"
      class="linnya-ui-recurrence__time"
      :model-value="timeValue"
      :aria-label="sharedComponentMessage('shared.recurrence.time')"
      @update:model-value="setTime"
    />
  </div>

  <div v-if="modelValue.kind === 'hourly'" class="linnya-ui-recurrence__row">
    <CustomSelect
      class="linnya-ui-recurrence__select"
      use-portal-to-body
      :model-value="modelValue.everyHours"
      :options="hourlyOptions"
      :trigger-aria-label="sharedComponentMessage('shared.recurrence.interval')"
      @update:model-value="everyHours => patch({ everyHours })"
    />
    <CustomSelect
      class="linnya-ui-recurrence__select"
      use-portal-to-body
      :model-value="modelValue.minute"
      :options="minuteOptions"
      :trigger-aria-label="sharedComponentMessage('shared.recurrence.minute')"
      @update:model-value="minute => patch({ minute })"
    />
  </div>
  <div
    v-else-if="modelValue.kind === 'weekly'"
    class="linnya-ui-recurrence__weekdays"
    role="group"
    :aria-label="sharedComponentMessage('shared.recurrence.weekdays')"
  >
    <button
      v-for="[day, labelKey] in ISO_WEEKDAYS"
      :key="day"
      type="button"
      class="linnya-ui-recurrence__weekday"
      :class="{ 'linnya-ui-is-selected': modelValue.weekdays.includes(day) }"
      :aria-pressed="modelValue.weekdays.includes(day)"
      @click="patch({ weekdays: toggleRecurrenceWeekday(modelValue.weekdays, day) })"
    >{{ sharedComponentMessage(labelKey) }}</button>
  </div>
  <CustomSelect
    v-else-if="modelValue.kind === 'monthly'"
    use-portal-to-body
    :model-value="String(modelValue.monthDay)"
    :options="monthDayOptions"
    :trigger-aria-label="sharedComponentMessage('shared.recurrence.monthDayLabel')"
    @update:model-value="value => patch({ monthDay: value === 'last' ? 'last' : Number(value) })"
  />
  <CustomTextInput
    v-else-if="modelValue.kind === 'cron'"
    control-class="linnya-ui-recurrence__cron"
    :model-value="modelValue.expression"
    :maxlength="CRON_MAX_LENGTH"
    :placeholder="sharedComponentMessage('shared.recurrence.cronPlaceholder')"
    :aria-label="sharedComponentMessage('shared.recurrence.kind.cron')"
    @update:model-value="expression => patch({ expression })"
  />
</template>

<script setup lang="ts" generic="Interval extends number">
import { computed } from 'vue';
import { useSharedComponentLocalization } from '../../../localization';
import type { SharedComponentMessageKey } from '../../../localization';
import { CustomSelect, type CustomSelectOption } from '../../select-menu';
import { CustomTextInput } from '../../text-entry';
import type { RecurrenceDraft, RecurrenceFieldsProps, RecurrenceKind } from '../definitions/recurrenceFields';
import { localDateTimeToDate, toggleRecurrenceWeekday, toLocalTime } from '../functions/recurrenceDraft';
import TimePicker from './TimePicker.vue';

defineOptions({ inheritAttrs: false });

const props = defineProps<RecurrenceFieldsProps<Interval>>();
const emit = defineEmits<{ 'update:modelValue': [value: RecurrenceDraft<Interval>] }>();

const { sharedComponentMessage } = useSharedComponentLocalization();

const KINDS = ['once', 'hourly', 'daily', 'weekdays', 'weekly', 'monthly', 'cron'] as const satisfies readonly RecurrenceKind[];
/** 星期短名与日期选择器共用同一组文案。 */
const ISO_WEEKDAYS = [
  [1, 'shared.simpleDatePicker.weekday.monday'],
  [2, 'shared.simpleDatePicker.weekday.tuesday'],
  [3, 'shared.simpleDatePicker.weekday.wednesday'],
  [4, 'shared.simpleDatePicker.weekday.thursday'],
  [5, 'shared.simpleDatePicker.weekday.friday'],
  [6, 'shared.simpleDatePicker.weekday.saturday'],
  [7, 'shared.simpleDatePicker.weekday.sunday'],
] as const satisfies readonly (readonly [number, SharedComponentMessageKey])[];
/** 与时间表合同一致：只给 1–28 号和最后一天，避免“31 号”在小月不跑。 */
const MONTH_DAY_MAX = 28;
/** 与时间表合同里自定义写法的长度上限一致。 */
const CRON_MAX_LENGTH = 120;

function patch(change: Partial<RecurrenceDraft<Interval>>): void {
  emit('update:modelValue', { ...props.modelValue, ...change });
}

const hasTimeOfDay = computed(() => props.modelValue.kind !== 'hourly' && props.modelValue.kind !== 'cron');
const timeValue = computed(() => localDateTimeToDate(props.modelValue.date, props.modelValue.time));
function setTime(value: Date | null): void {
  if (value) patch({ time: toLocalTime(value) });
}

const kindOptions = computed<CustomSelectOption<RecurrenceKind>[]>(() => KINDS.map(kind => ({
  value: kind,
  text: sharedComponentMessage(`shared.recurrence.kind.${kind}`),
})));

const hourlyOptions = computed<CustomSelectOption<Interval>[]>(() => props.hourlyIntervals.map(hours => ({
  text: sharedComponentMessage('shared.recurrence.everyHours', { hours }),
  value: hours,
})));

const minuteOptions = computed<CustomSelectOption<number>[]>(() => Array.from({ length: 60 }, (_, minute) => ({
  text: minute === 0
    ? sharedComponentMessage('shared.recurrence.onTheHour')
    : sharedComponentMessage('shared.recurrence.atMinute', { minute }),
  value: minute,
})));

const monthDayOptions = computed<CustomSelectOption<string>[]>(() => [
  ...Array.from({ length: MONTH_DAY_MAX }, (_, index) => ({
    text: sharedComponentMessage('shared.recurrence.monthDay', { day: index + 1 }),
    value: String(index + 1),
  })),
  { text: sharedComponentMessage('shared.recurrence.monthLast'), value: 'last' },
]);
</script>

<!-- 一行是一个项目或一段对话，每格高度是这段时间的工作量。 -->
<template>
  <div class="workbench-range__row">
    <slot />
    <div ref="track" class="workbench-range__track" @keydown="moveFocus">
      <button
        v-for="(cell, order) in row.cells"
        :key="cell.index"
        type="button"
        class="workbench-range__cell"
        :class="{ 'is-running': cell.index === runningIndex }"
        :style="{ left: `${cell.index / count * 100}%`, width: `${100 / count}%`, '--range-height': `${height(cell)}%` }"
        :tabindex="order === current ? 0 : -1"
        :aria-label="describe(cell)"
        :data-activity-cell="cell.index"
        @mouseenter="emit('preview', $event, cell.index)"
        @mouseleave="emit('leave', $event)"
        @focus="enter($event, cell.index)"
        @blur="emit('leave', $event)"
        @click="emit('drill', cell.index)"
      />
    </div>
    <span class="workbench-range__number">{{ activityHours(row.work_ms, t) }}</span>
    <span v-if="outputs" class="workbench-range__number is-outputs">{{ row.output_count || '' }}</span>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, useTemplateRef } from 'vue';
import type { WorkbenchActivityCell, WorkbenchActivityRow } from '@app/schemas/workbench';
import { activityHours } from '../functions/activityRangeText';
import { useWorkbenchLocalization } from './useWorkbenchLocalization';

const props = defineProps<{
  row: WorkbenchActivityRow;
  count: number;
  /** 图上最高的一格。项目行和展开的对话行用同一个尺度，才能直接比高矮。 */
  peak: number;
  runningIndex: number;
  outputs: boolean;
  describe: (cell: WorkbenchActivityCell) => string;
}>();
const emit = defineEmits<{ preview: [event: Event, index: number]; leave: [event: Event]; drill: [index: number] }>();
const { workbenchMessage: t } = useWorkbenchLocalization();

/** 很短的工作也要看得见、点得到，最矮留 6%。 */
function height(cell: WorkbenchActivityCell): number {
  return props.peak > 0 ? Math.max(6, cell.work_ms / props.peak * 100) : 6;
}

// 一行可能有五十多格，只占一个 Tab 位，左右方向键逐格走。默认停在最近的一格。
const track = useTemplateRef('track');
const focused = ref<number | null>(null);
const current = computed(() => {
  const order = props.row.cells.findIndex(cell => cell.index === focused.value);
  return order < 0 ? props.row.cells.length - 1 : order;
});
function enter(event: Event, index: number): void {
  focused.value = index;
  emit('preview', event, index);
}
function moveFocus(event: KeyboardEvent): void {
  const step = event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0;
  const next = step && track.value?.querySelectorAll('button')[current.value + step];
  if (!next) return;
  event.preventDefault();
  next.focus();
}
</script>

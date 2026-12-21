<!-- 展开一个项目后，同一张图里逐个对话的工作量。 -->
<template>
  <div class="workbench-range__conversations">
    <ActivityRangeRow
      v-for="row in shown"
      :key="row.id"
      :row="row"
      :count="count"
      :peak="peak"
      :running-index="row.running ? nowIndex : -1"
      :outputs="outputs"
      :describe="cell => describe(name(row), cell)"
      :data-range-conversation="row.id"
      @preview="(event, index) => emit('preview', event, () => find(row.id, index))"
      @leave="event => emit('leave', event)"
      @drill="index => emit('drill', index)"
    >
      <button
        type="button"
        class="workbench-activity-link workbench-range__name"
        :data-linnya-tooltip="name(row)"
        data-linnya-tooltip-truncated-only
        @click="emit('open', { kind: 'conversation', projectId, conversationId: row.id })"
      ><span>{{ name(row) }}</span></button>
    </ActivityRangeRow>
    <p v-if="failed" class="workbench-range__note" role="status">
      {{ result ? t('workbench.stale', { time: historyTime(result.generated_at) }) : t('workbench.activity.failed') }}
      <BaseButton variant="plain" size="sm" @click="refreshWorkbench()">{{ t('workbench.retry') }}</BaseButton>
    </p>
    <SkeletonRows v-else-if="!result" :rows="2" :label="t('workbench.section.activity')" />
    <button v-else-if="expansion === 'first' && hidden" type="button" class="workbench-activity-link workbench-range__note" data-testid="activity-more-conversations" @click="emit('all')">
      {{ t('workbench.activity.moreConversations', { count: hidden }) }}
    </button>
    <p v-else-if="hidden" class="workbench-range__note">{{ t('workbench.activity.unlistedConversations', { count: hidden }) }}</p>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { useHistoryTime } from '@app/localization';
import type { WorkbenchActivityCell, WorkbenchActivityRow, WorkbenchActivityTotalsQuery } from '@app/schemas/workbench';
import { BaseButton, SkeletonRows } from '@linnya/renderer-ui';
import { readWorkbenchActivityTotals } from '../adapters/workbenchClient';
import type { ActivityCellDetail } from '../definitions/activity';
import type { WorkbenchTarget } from '../definitions/workbenchPresentation';
import type { ActivityExpansion } from '../definitions/workbenchState';
import { refreshWorkbench } from '../orchestration/refreshWorkbench';
import { useWindowRead } from '../orchestration/useWindowRead';
import ActivityRangeRow from './ActivityRangeRow.vue';
import { useWorkbenchLocalization } from './useWorkbenchLocalization';

const FIRST_ROWS = 5;

const props = defineProps<{
  query: WorkbenchActivityTotalsQuery;
  projectId: string;
  expansion: ActivityExpansion;
  count: number;
  peak: number;
  nowIndex: number;
  outputs: boolean;
  describe: (name: string, cell: WorkbenchActivityCell) => string;
}>();
const emit = defineEmits<{
  open: [target: WorkbenchTarget];
  all: [];
  preview: [event: Event, find: () => ActivityCellDetail | null];
  leave: [event: Event];
  drill: [index: number];
}>();
const { workbenchMessage: t } = useWorkbenchLocalization();
const { historyTime } = useHistoryTime();
// 查询对象只在时间段或项目变了时才换。跟着图表数据重新生成的话，每次刷新都会先清空再读。
const { result, failed } = useWindowRead(
  computed(() => ({ ...props.query, project_id: props.projectId })), readWorkbenchActivityTotals,
);
const shown = computed(() => result.value?.rows.slice(0, props.expansion === 'all' ? undefined : FIRST_ROWS) ?? []);
const hidden = computed(() => (result.value?.row_count ?? 0) - shown.value.length);

function name(row: WorkbenchActivityRow): string {
  return row.title ?? t('workbench.untitledConversation');
}
function find(id: string, index: number): ActivityCellDetail | null {
  const row = shown.value.find(item => item.id === id);
  const cell = row?.cells.find(item => item.index === index);
  return row && cell ? { name: name(row), cell, conversation: true } : null;
}
</script>

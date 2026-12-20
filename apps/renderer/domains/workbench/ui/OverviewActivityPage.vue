<template>
  <div class="workbench-activity" role="tabpanel" :aria-label="t('workbench.section.activity')">
    <ActivityHeader
      :range="range"
      :scale="scale"
      :scales="layout === 'timeline'"
      :selected="selected"
      :today="today"
      :earlier="result?.previous_at !== null"
      :totals="totals"
      @move="move"
      @select="select"
      @scale="setScale"
    />
    <div v-if="problem" class="workbench-view__partial" role="status" data-testid="activity-problem">
      <span>{{ problem }}</span>
      <BaseButton variant="plain" size="sm" @click="retry">{{ t('workbench.retry') }}</BaseButton>
    </div>
    <div v-if="truncated" class="workbench-view__partial" role="status" data-testid="activity-truncated">
      {{ t('workbench.activity.truncated') }}
    </div>
    <div ref="scroll" class="workbench-activity__scroll" data-linnya-scrollbar="large" data-testid="activity-scroll">
      <div>
        <SkeletonRows v-if="!result && loading" :rows="5" :label="t('workbench.section.activity')" />
        <p v-else-if="empty" class="workbench-empty" data-testid="activity-empty">{{ empty }}</p>
        <ActivityRangeChart
          v-else-if="chart && totalsQuery && chart.rows.length"
          :totals="chart"
          :query="totalsQuery"
          :scale="scale"
          :summary="summary"
          :today="today"
          :outputs="showOutputs"
          :expanded="expanded"
          @open="target => emit('open', target)"
          @expand="expand"
          @drill="drill"
        />
        <ActivityTimeline
          v-else-if="layout === 'timeline' && visibleDays[0]"
          :day="visibleDays[0]"
          :now="now"
          :outputs="showOutputs"
          :step="display.fields.step"
          @open="target => emit('open', target)"
          @need="item => emit('need', item)"
        />
        <template v-else-if="layout === 'log'">
          <ActivityLog :days="visibleDays" :counted="complete" :now="now" :outputs="showOutputs" @open="target => emit('open', target)" />
          <SkeletonRows v-if="olderLoading" :rows="2" :label="t('workbench.section.activity')" />
          <LoadMoreTail v-if="earliest !== null && !olderFailed" :key="olderPages.length" :root="scroll" @reach="loadOlder" />
        </template>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { onBeforeUnmount, useTemplateRef, watch } from 'vue';
import type { WorkbenchSummary } from '@app/schemas/workbench';
import { BaseButton, SkeletonRows } from '@linnya/renderer-ui';
import type { OverviewNeedItem } from '../definitions/overviewProjection';
import type { WorkbenchTarget } from '../definitions/workbenchPresentation';
import { useOverviewActivity } from '../orchestration/useOverviewActivity';
import { useWorkbenchViewStore } from '../store/workbenchViewStore';
import ActivityHeader from './ActivityHeader.vue';
import ActivityLog from './ActivityLog.vue';
import ActivityRangeChart from './ActivityRangeChart.vue';
import ActivityTimeline from './ActivityTimeline.vue';
import LoadMoreTail from './LoadMoreTail.vue';
import { useScrollRestore } from './useScrollRestore';
import { useWorkbenchLocalization } from './useWorkbenchLocalization';
import { useWorkbenchPresentation } from './useWorkbenchPresentation';

const props = defineProps<{ summary: WorkbenchSummary }>();
const emit = defineEmits<{ open: [target: WorkbenchTarget]; need: [item: OverviewNeedItem] }>();
const { workbenchMessage: t } = useWorkbenchLocalization();
const view = useWorkbenchViewStore();
const {
  layout, scale, display, today, selected, range, now, visibleDays, showOutputs, result,
  chart, totalsQuery, expanded, expand, earliest, loadOlder, olderPages, olderLoading, olderFailed,
  select, move, setScale, drill, retry, position, loading, problem, truncated, complete, totals, empty,
} = useOverviewActivity(() => props.summary, useWorkbenchPresentation(), t);
const scroll = useTemplateRef('scroll');
const { stop: stopRestore } = useScrollRestore(scroll, view.activityPosition?.scrollTop ?? 0);
watch([() => range.value.from, scale, layout], () => {
  stopRestore();
  if (scroll.value) scroll.value.scrollTop = 0;
});
onBeforeUnmount(() => {
  if (view.page === 'activity') view.rememberActivity(position(scroll.value?.scrollTop ?? 0));
});
</script>

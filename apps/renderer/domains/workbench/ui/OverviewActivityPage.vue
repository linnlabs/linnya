<template>
  <div class="workbench-activity" role="tabpanel" :aria-label="t('workbench.section.activity')">
    <header v-if="layout === 'timeline'" class="workbench-activity__header">
      <IconButton size="sm" :label="t('workbench.activity.prev')" data-testid="activity-prev" @click="move(-1)">
        <ChevronIcon direction="left" />
      </IconButton>
      <strong v-if="date.relative">{{ date.relative }}</strong>
      <time :class="{ 'is-relative': date.relative }" :data-day="day">{{ date.date }}</time>
      <IconButton size="sm" :label="t('workbench.activity.next')" :disabled="day >= today" data-testid="activity-next" @click="move(1)">
        <ChevronIcon direction="right" />
      </IconButton>
      <span v-if="totals" class="workbench-activity__summary" data-testid="activity-totals" :data-linnya-tooltip="totals">{{ totals }}</span>
    </header>
    <div v-if="problem" class="workbench-view__partial" role="status" data-testid="activity-problem">
      <span>{{ problem }}</span>
      <BaseButton variant="plain" size="sm" @click="refreshWorkbench()">{{ t('workbench.retry') }}</BaseButton>
    </div>
    <div v-if="result?.truncated" class="workbench-view__partial" role="status" data-testid="activity-truncated">
      {{ t('workbench.activity.truncated') }}
    </div>
    <div ref="scroll" class="workbench-activity__scroll" data-linnya-scrollbar="large" data-testid="activity-scroll">
      <SkeletonRows v-if="!result && loading" :rows="5" :label="t('workbench.section.activity')" />
      <p v-else-if="empty" class="workbench-empty" data-testid="activity-empty">{{ empty }}</p>
      <ActivityTimeline
        v-else-if="layout === 'timeline' && visibleDays[0]"
        :day="visibleDays[0]"
        :now="now"
        :outputs="showOutputs"
        :step="display.fields.step"
        @open="target => emit('open', target)"
        @need="item => emit('need', item)"
      />
      <ActivityLog
        v-else-if="layout === 'log'"
        :days="visibleDays"
        :counted="complete"
        :now="now"
        :outputs="showOutputs"
        @open="target => emit('open', target)"
      />
      <BaseButton
        v-if="layout === 'log' && result && days < MAX_ACTIVITY_DAYS"
        class="workbench-activity__earlier"
        variant="plain"
        size="sm"
        :disabled="loading"
        data-testid="activity-earlier"
        @click="earlier"
      >
        {{ t('workbench.activity.more') }}
      </BaseButton>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, useTemplateRef, watch } from 'vue';
import { formatCalendarDay } from '@app/localization';
import type { WorkbenchSummary } from '@app/schemas/workbench';
import { BaseButton, IconButton, SkeletonRows } from '@linnya/renderer-ui';
import { ChevronIcon } from '@linnya/renderer-ui/icons';
import type { OverviewNeedItem } from '../definitions/overviewProjection';
import type { WorkbenchTarget } from '../definitions/workbenchPresentation';
import { MAX_ACTIVITY_DAYS } from '../functions/activityTime';
import { refreshWorkbench } from '../orchestration/refreshWorkbench';
import { useOverviewActivity } from '../orchestration/useOverviewActivity';
import { useWorkbenchViewStore } from '../store/workbenchViewStore';
import ActivityLog from './ActivityLog.vue';
import ActivityTimeline from './ActivityTimeline.vue';
import { useWorkbenchLocalization } from './useWorkbenchLocalization';
import { useWorkbenchPresentation } from './useWorkbenchPresentation';

const props = defineProps<{ summary: WorkbenchSummary }>();
const emit = defineEmits<{ open: [target: WorkbenchTarget]; need: [item: OverviewNeedItem] }>();
const { currentLocale, workbenchMessage: t } = useWorkbenchLocalization();
const view = useWorkbenchViewStore();
const {
  layout, display, today, day, days, now, visibleDays, showOutputs, result,
  move, earlier, loading, problem, complete, totals, empty,
} = useOverviewActivity(() => props.summary, useWorkbenchPresentation(), t);
const date = computed(() => formatCalendarDay(day.value, today.value, currentLocale.value));
const scroll = useTemplateRef('scroll');
let restore = view.activityPosition?.scrollTop ?? 0;
watch([day, layout], () => {
  restore = 0;
  if (scroll.value) scroll.value.scrollTop = 0;
});
// 内容异步到达后再恢复，工具换步和分钟时钟不能把用户带回原位置。
watch(result, value => {
  if (value && scroll.value && restore) {
    scroll.value.scrollTop = restore;
    restore = 0;
  }
}, { flush: 'post' });
onBeforeUnmount(() => {
  if (view.page === 'activity') {
    view.rememberActivity({ day: day.value, days: days.value, scrollTop: scroll.value?.scrollTop ?? 0 });
  }
});
</script>

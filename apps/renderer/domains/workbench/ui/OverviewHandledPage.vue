<template>
  <div class="workbench-activity" role="tabpanel" :aria-label="t('workbench.handled.title')" data-testid="workbench-handled">
    <header class="workbench-activity__header">
      <IconButton ref="back" size="sm" :label="t('workbench.handled.back')" data-testid="workbench-handled-back" @click="view.closeHandled()">
        <ChevronIcon direction="left" />
      </IconButton>
      <strong>{{ t('workbench.handled.title') }}</strong>
    </header>
    <div v-if="problem" class="workbench-view__partial" role="status" data-testid="workbench-handled-problem">
      <span>{{ problem }}</span>
      <BaseButton v-if="failed" variant="plain" size="sm" @click="loadNext">{{ t('workbench.retry') }}</BaseButton>
    </div>
    <OverviewTaskPluginNote :tasks="findInactiveTasks(summary.projects)" message="workbench.handled.tasksOff" @open="target => emit('open', target)" />
    <div ref="scroll" class="workbench-activity__scroll" data-linnya-scrollbar="large">
      <div>
        <p v-if="pages.length && !days.length && !problem" class="workbench-empty">{{ t('workbench.handled.empty') }}</p>
        <section v-for="day in days" :key="day.from">
          <h2 class="workbench-group-title">{{ dayLabel(day.from) }}</h2>
          <button
            v-for="row in day.rows"
            :key="row.key"
            type="button"
            class="workbench-list-row workbench-need-row"
            :data-handled="row.key"
            @click="emit('open', row.target)"
          >
            <OverviewNeedIcon :kind="row.kind" />
            <span class="workbench-need-row__project" :data-linnya-tooltip="row.project" data-linnya-tooltip-truncated-only><MiddleTruncateText :text="row.project" /></span>
            <span class="workbench-need-row__subject" :data-linnya-tooltip="`${row.title} · ${row.verdict}`" data-linnya-tooltip-truncated-only>
              <span class="workbench-need-row__title">{{ row.title }}</span>
              <span class="workbench-need-row__note">{{ row.verdict }}</span>
            </span>
            <span class="workbench-need-row__wait">{{ row.time }}</span>
          </button>
        </section>
        <SkeletonRows v-if="loading" :rows="pages.length ? 2 : 5" :label="t('workbench.handled.title')" />
        <LoadMoreTail v-if="more && !failed" :key="pages.length" :root="scroll" @reach="loadNext" />
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { onBeforeUnmount, onMounted, useTemplateRef } from 'vue';
import { formatCalendarDay, useHistoryTime } from '@app/localization';
import type { WorkbenchSummary } from '@app/schemas/workbench';
import { BaseButton, IconButton, MiddleTruncateText, SkeletonRows, useEscapeLayer } from '@linnya/renderer-ui';
import { ChevronIcon } from '@linnya/renderer-ui/icons';
import type { WorkbenchTarget } from '../definitions/workbenchPresentation';
import { activityDayText } from '../functions/activityRangeText';
import { findInactiveTasks } from '../functions/taskAvailability';
import { useHandledNeeds } from '../orchestration/useHandledNeeds';
import { useWorkbenchViewStore } from '../store/workbenchViewStore';
import LoadMoreTail from './LoadMoreTail.vue';
import OverviewNeedIcon from './OverviewNeedIcon.vue';
import OverviewTaskPluginNote from './OverviewTaskPluginNote.vue';
import { useScrollRestore } from './useScrollRestore';
import { useWorkbenchLocalization } from './useWorkbenchLocalization';

const props = defineProps<{ summary: WorkbenchSummary }>();
const emit = defineEmits<{ open: [target: WorkbenchTarget] }>();
const { currentLocale, workbenchMessage: t } = useWorkbenchLocalization();
const { now } = useHistoryTime();
const view = useWorkbenchViewStore();
const { pages, days, more, loading, failed, loadNext, problem } = useHandledNeeds(() => props.summary, t);

function dayLabel(day: number): string {
  return formatCalendarDay(day, now.value, currentLocale.value).relative || activityDayText(day, now.value, currentLocale.value);
}

useEscapeLayer({ active: () => true, onEscape: view.closeHandled });
const back = useTemplateRef('back');
const scroll = useTemplateRef('scroll');
useScrollRestore(scroll, view.handledScroll ?? 0);
onMounted(() => back.value?.element?.focus());
onBeforeUnmount(() => {
  // 点返回时位置已经清空，只有离开总览才留下返回点。
  if (view.handledScroll !== null) view.openHandled(scroll.value?.scrollTop ?? 0);
});
</script>

<template>
  <main class="workbench-view" data-testid="workbench-view">
    <div class="workbench-overview">
      <div v-if="loadState === 'error'" class="workbench-view__state" role="alert">
        <p>{{ workbenchMessage('workbench.loadFailed') }}</p>
        <BaseButton variant="secondary" size="md" @click="emit('retry')">
          {{ workbenchMessage('workbench.retry') }}
        </BaseButton>
      </div>
      <SkeletonRows v-else-if="!summary" class="workbench-view__skeleton" :rows="5" :label="workbenchMessage('workbench.title')" />
      <template v-else>
        <OverviewHeader :page="view.page" :inbox-count="inboxCount" @select="selectPage" />
        <div v-if="readProblem" class="workbench-view__partial" role="status" data-testid="workbench-partial">
          <span>{{ readProblem }}</span>
          <BaseButton variant="plain" size="sm" @click="emit('retry')">{{ workbenchMessage('workbench.retry') }}</BaseButton>
        </div>
        <OverviewNeedsPage v-if="view.page === 'needs'" :summary="summary" @open="target => emit('open', target)">
          <template v-if="$slots.decision" #decision="slotProps"><slot name="decision" v-bind="slotProps" /></template>
          <template v-if="$slots.question" #question="slotProps"><slot name="question" v-bind="slotProps" /></template>
          <template v-if="$slots.approval" #approval="slotProps"><slot name="approval" v-bind="slotProps" /></template>
          <template v-if="$slots.preview" #preview="slotProps"><slot name="preview" v-bind="slotProps" /></template>
        </OverviewNeedsPage>
        <OverviewProjectsPage
          v-else-if="view.page === 'projects'"
          :summary="summary"
          @open="target => emit('open', target)"
          @choose-progress="project => emit('choose-progress', project)"
          @clear-progress="project => emit('clear-progress', project)"
        >
          <template v-if="$slots.excerpt" #excerpt="slotProps"><slot name="excerpt" v-bind="slotProps" /></template>
        </OverviewProjectsPage>
        <slot v-else-if="view.page === 'inbox'" name="inbox" />
        <OverviewActivityPage
          v-else
          :summary="summary"
          @open="target => emit('open', target)"
          @need="openWaitingNeed"
        />
      </template>
    </div>
  </main>
</template>

<script setup lang="ts">
import { computed, nextTick, provide } from 'vue';
import { useHistoryTime } from '@app/localization';
import type { WorkbenchProject, WorkbenchSummary } from '@app/schemas/workbench';
import { BaseButton, SkeletonRows } from '@linnya/renderer-ui';
import type { OverviewNeedItem } from '../definitions/overviewProjection';
import type { OverviewPage } from '../definitions/overviewDisplay';
import type { OverviewNeedSlots } from '../definitions/overviewSlots';
import { WORKBENCH_STALE_KEY, WORKBENCH_UNAVAILABLE_KEY, type WorkbenchTarget } from '../definitions/workbenchPresentation';
import type { WorkbenchLoadState } from '../definitions/workbenchState';
import { initialOverviewPage } from '../functions/overviewDisplay';
import { useOverviewDisplayStore } from '../store/overviewDisplayStore';
import { useWorkbenchViewStore } from '../store/workbenchViewStore';
import OverviewActivityPage from './OverviewActivityPage.vue';
import OverviewHeader from './OverviewHeader.vue';
import OverviewNeedsPage from './OverviewNeedsPage.vue';
import OverviewProjectsPage from './OverviewProjectsPage.vue';
import { useWorkbenchLocalization } from './useWorkbenchLocalization';
import '../styles/workbench.css';

const props = defineProps<{
  summary: WorkbenchSummary | null;
  loadState: WorkbenchLoadState;
  returning: boolean;
  inboxCount?: number;
}>();
const emit = defineEmits<{
  open: [target: WorkbenchTarget];
  retry: [];
  'choose-progress': [project: WorkbenchProject];
  'clear-progress': [project: WorkbenchProject];
}>();
defineSlots<OverviewNeedSlots & { inbox?: () => unknown; excerpt?: (props: { markdown: string }) => unknown }>();

const { workbenchMessage } = useWorkbenchLocalization();
const { historyTime } = useHistoryTime();
const view = useWorkbenchViewStore();
const preferences = useOverviewDisplayStore();

function selectPage(page: OverviewPage): void {
  view.enterPage(page);
  preferences.update({ last: page });
}

async function openWaitingNeed(item: OverviewNeedItem): Promise<void> {
  selectPage('needs');
  // 先挂载列表，再走普通选中流程，让分栏把焦点交给面板并滚到对应行。
  await nextTick();
  view.openNeedPanel(item);
}

// 启动偏好只决定从侧栏进入时的首屏，返回时沿用会话里的页面和面板。
if (!props.returning) selectPage(initialOverviewPage(preferences.display));

provide(WORKBENCH_UNAVAILABLE_KEY, computed(() => props.summary?.unavailable ?? []));
provide(WORKBENCH_STALE_KEY, computed(() => props.loadState === 'stale'));

/** 整次没读到比缺几个来源更要紧，两者都有时只说前者。 */
const readProblem = computed(() => {
  if (!props.summary || view.page === 'activity') return null;
  if (props.loadState === 'stale') {
    return workbenchMessage('workbench.stale', { time: historyTime(props.summary.generated_at) });
  }
  if (props.summary.unavailable.length === 0) return null;
  return workbenchMessage('workbench.partial', {
    sources: props.summary.unavailable.map(source => workbenchMessage(`workbench.source.${source}`))
      .join(workbenchMessage('workbench.listSeparator')),
  });
});
</script>

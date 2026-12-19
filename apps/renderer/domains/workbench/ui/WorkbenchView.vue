<!--
  跨项目工作台：有动静或最近一天有进展、产出的项目各一张卡，需要用户处理的排在前面（顺序由 App Server 排好）；
  其余收成一行。
-->
<template>
  <main ref="scroller" class="workbench-view" data-testid="workbench-view" data-linnya-scrollbar="large" @scroll.passive="rememberScroll">
    <div class="workbench-view__inner">
      <PageSectionHeader :title="workbenchMessage('workbench.title')" :subtitle="workbenchMessage('workbench.subtitle')" />

      <div v-if="loadState === 'error'" class="workbench-view__state" role="alert">
        <p>{{ workbenchMessage('workbench.loadFailed') }}</p>
        <BaseButton variant="secondary" size="md" @click="emit('retry')">{{ workbenchMessage('workbench.retry') }}</BaseButton>
      </div>

      <SkeletonRows v-else-if="!summary" class="workbench-view__skeleton" :rows="5" :label="workbenchMessage('workbench.title')" />

      <template v-else>
        <div v-if="readProblem" class="workbench-view__partial" role="status" data-testid="workbench-partial">
          <span>{{ readProblem }}</span>
          <button type="button" class="workbench-link" @click="emit('retry')">{{ workbenchMessage('workbench.retry') }}</button>
        </div>

        <div v-if="active.length === 0" class="workbench-view__state" data-testid="workbench-empty">
          <p class="workbench-view__state-title">{{ workbenchMessage(uncertain ? 'workbench.empty.uncertainTitle' : 'workbench.empty.title') }}</p>
          <p>{{ workbenchMessage(emptyHint) }}</p>
        </div>

        <WorkbenchProjectCard
          v-for="project in active"
          :key="project.project_id"
          :project="project"
          @open="target => emit('open', target)"
          @choose-progress="emit('choose-progress', project)"
          @clear-progress="emit('clear-progress', project)"
        >
          <template #excerpt="slotProps"><slot name="excerpt" v-bind="slotProps" /></template>
          <template v-if="$slots.decision" #decision="slotProps"><slot name="decision" v-bind="slotProps" /></template>
        </WorkbenchProjectCard>

        <section v-if="quiet.length > 0" class="workbench-view__quiet">
          <h2 class="workbench-block__title">{{ workbenchMessage(uncertain ? 'workbench.quiet.uncertainTitle' : 'workbench.quiet.title') }}</h2>
          <WorkbenchQuietRow
            v-for="project in quiet"
            :key="project.project_id"
            :project="project"
            :expanded="view.expanded.has(`quiet:${project.project_id}`)"
            @toggle="view.toggle(`quiet:${project.project_id}`)"
          >
            <WorkbenchProjectCard
              :project="project"
              @open="target => emit('open', target)"
              @choose-progress="emit('choose-progress', project)"
              @clear-progress="emit('clear-progress', project)"
            >
              <template #excerpt="slotProps"><slot name="excerpt" v-bind="slotProps" /></template>
            </WorkbenchProjectCard>
          </WorkbenchQuietRow>
        </section>
      </template>
    </div>
  </main>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, provide, ref } from 'vue';
import type { PendingDecision } from '@app/schemas/conversation-decisions';
import type { WorkbenchProject, WorkbenchSummary } from '@app/schemas/workbench';
import { useHistoryTime } from '@app/localization';
import { BaseButton, PageSectionHeader, SkeletonRows } from '@linnya/renderer-ui';
import { WORKBENCH_STALE_KEY, WORKBENCH_UNAVAILABLE_KEY, type WorkbenchTarget } from '../definitions/workbenchPresentation';
import { isQuietProject, isQuietUncertain } from '../functions/workbenchProjects';
import type { WorkbenchLoadState } from '../store/workbenchStore';
import { useWorkbenchViewStore } from '../store/workbenchViewStore';
import { useWorkbenchLocalization } from './useWorkbenchLocalization';
import WorkbenchProjectCard from './WorkbenchProjectCard.vue';
import WorkbenchQuietRow from './WorkbenchQuietRow.vue';
import '../styles/workbench.css';

const props = defineProps<{
  readonly summary: WorkbenchSummary | null;
  readonly loadState: WorkbenchLoadState;
  /** 从别处返回时回到离开前的位置；从侧栏重新进来则从头看。 */
  readonly restoreScroll: boolean;
}>();
const emit = defineEmits<{
  open: [target: WorkbenchTarget];
  retry: [];
  'choose-progress': [project: WorkbenchProject];
  'clear-progress': [project: WorkbenchProject];
}>();
defineSlots<{
  excerpt?: (props: { markdown: string }) => unknown;
  decision?: (props: { card: PendingDecision }) => unknown;
}>();

const { workbenchMessage } = useWorkbenchLocalization();
const { historyTime } = useHistoryTime();
const view = useWorkbenchViewStore();
provide(WORKBENCH_UNAVAILABLE_KEY, computed(() => props.summary?.unavailable ?? []));
provide(WORKBENCH_STALE_KEY, computed(() => props.loadState === 'stale'));
const scroller = ref<HTMLElement | null>(null);

function projectsByQuiet(quietOnes: boolean): WorkbenchProject[] {
  const { summary } = props;
  return summary?.projects.filter(project => isQuietProject(project, summary.generated_at) === quietOnes) ?? [];
}
const active = computed(() => projectsByQuiet(false));
const quiet = computed(() => projectsByQuiet(true));
const uncertain = computed(() => props.loadState === 'stale' || isQuietUncertain(props.summary?.unavailable ?? []));
const emptyHint = computed(() => {
  if (props.summary?.projects.length === 0) return 'workbench.empty.noProject';
  return uncertain.value ? 'workbench.empty.uncertainHint' : 'workbench.empty.hint';
});

/** 整次没读到比缺几个来源更要紧，两者都有时只说前者。 */
const readProblem = computed(() => {
  if (!props.summary) return null;
  if (props.loadState === 'stale') return workbenchMessage('workbench.stale', { time: historyTime(props.summary.generated_at) });
  if (props.summary.unavailable.length === 0) return null;
  return workbenchMessage('workbench.partial', {
    sources: props.summary.unavailable.map(source => workbenchMessage(`workbench.source.${source}`))
      .join(workbenchMessage('workbench.listSeparator')),
  });
});

function rememberScroll(): void {
  if (scroller.value) view.rememberScroll(scroller.value.scrollTop);
}

onMounted(async () => {
  if (!props.restoreScroll) {
    view.rememberScroll(0);
    return;
  }
  // 汇总仍在 store 里，首次渲染就有完整高度；等这一帧的 DOM 就绪再滚。
  const top = view.scrollTop;
  await nextTick();
  scroller.value?.scrollTo({ top });
});
</script>

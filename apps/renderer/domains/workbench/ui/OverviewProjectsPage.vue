<template>
  <OverviewSplit :selected="active?.project_id ?? null">
    <p v-if="!summary.projects.length" class="workbench-empty" data-testid="workbench-empty">
      {{ workbenchMessage('workbench.empty.noProject') }}
    </p>
    <div v-if="projects.active.length" :class="{ 'workbench-project-grid': cards }">
      <OverviewProjectBlock
        v-for="entry in projects.active"
        :key="entry.project.project_id"
        :entry="entry"
        :fields="display.fields"
        :cards="cards"
        :compact="!!active"
        :selected="active?.project_id === entry.project.project_id"
        @inspect="view.openProjectPanel(entry.project.project_id)"
      />
    </div>
    <p v-if="projects.quiet.length" class="workbench-quiet-line">
      <span>{{ quietPrefix }}</span>
      <template v-for="(project, index) in projects.quiet" :key="project.project_id">
        <span v-if="index > 0" aria-hidden="true">{{ workbenchMessage('workbench.listSeparator') }}</span>
        <button
          type="button"
          class="workbench-quiet-link"
          data-testid="workbench-quiet-project"
          :data-project-id="project.project_id"
          :data-overview-id="project.project_id"
          :aria-current="active?.project_id === project.project_id ? 'true' : undefined"
          @click="view.openProjectPanel(project.project_id)"
        >{{ project.name }}</button>
      </template>
    </p>
    <template #panel>
      <OverviewProjectPanel
        v-if="active"
        :project="active"
        @close="view.closePanel"
        @open="target => emit('open', target)"
        @choose-progress="project => emit('choose-progress', project)"
        @clear-progress="project => emit('clear-progress', project)"
      >
        <template v-if="$slots.excerpt" #excerpt="slotProps"><slot name="excerpt" v-bind="slotProps" /></template>
      </OverviewProjectPanel>
    </template>
  </OverviewSplit>
</template>

<script setup lang="ts">
import { computed, watch } from 'vue';
import type { WorkbenchProject, WorkbenchSummary } from '@app/schemas/workbench';
import type { WorkbenchTarget } from '../definitions/workbenchPresentation';
import { collectProjectOverview } from '../functions/overviewProjection';
import { isQuietUncertain } from '../functions/workbenchProjects';
import { useOverviewDisplayStore } from '../store/overviewDisplayStore';
import { useWorkbenchViewStore } from '../store/workbenchViewStore';
import OverviewProjectBlock from './OverviewProjectBlock.vue';
import OverviewProjectPanel from './OverviewProjectPanel.vue';
import OverviewSplit from './OverviewSplit.vue';
import { useWorkbenchLocalization } from './useWorkbenchLocalization';
import { useWorkbenchStale } from './useWorkbenchStale';

const props = defineProps<{ summary: WorkbenchSummary }>();
const emit = defineEmits<{
  open: [target: WorkbenchTarget];
  'choose-progress': [project: WorkbenchProject];
  'clear-progress': [project: WorkbenchProject];
}>();
defineSlots<{ excerpt?: (props: { markdown: string }) => unknown }>();

const { currentLocale, workbenchMessage } = useWorkbenchLocalization();
const stale = useWorkbenchStale();
const view = useWorkbenchViewStore();
const preferences = useOverviewDisplayStore();
const display = computed(() => preferences.display.projects);
const projects = computed(() => collectProjectOverview(props.summary, display.value.sort, currentLocale.value, workbenchMessage));
const quietPrefix = computed(() => workbenchMessage(
  stale.value || isQuietUncertain(props.summary.unavailable) ? 'workbench.quiet.uncertainLine' : 'workbench.quiet.line',
  { count: projects.value.quiet.length },
));
const active = computed(() => {
  const panel = view.activePanel;
  if (panel?.kind !== 'project') return null;
  return props.summary.projects.find(project => project.project_id === panel.projectId) ?? null;
});
const cards = computed(() => !active.value && display.value.view === 'cards');

// 项目可能在离开总览期间被删除，返回时也要清掉失效的选中项。
watch(active, project => {
  if (!project && view.activePanel?.kind === 'project') view.closePanel();
}, { immediate: true });
</script>

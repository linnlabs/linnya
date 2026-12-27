<!-- 一周、一个月、一年的工作量：一行一个项目，展开看对话，点一格看进去。 -->
<template>
  <div class="workbench-range" :class="{ 'has-outputs': outputs }" data-testid="activity-range">
    <div class="workbench-range__axis" aria-hidden="true">
      <div>
        <div v-for="tick in ticks" :key="tick.index" class="workbench-range__tick" :class="{ 'is-last': tick.index + tick.span === count }" :style="{ left: percent(tick.index), '--tick-width': percent(tick.span) }"><span>{{ tick.label }}</span></div>
      </div>
      <span class="workbench-range__number">{{ t('workbench.activity.workColumn') }}</span>
      <span v-if="outputs" class="workbench-range__number is-outputs">{{ t('workbench.activity.outputColumn') }}</span>
    </div>
    <div class="workbench-range__body">
      <div class="workbench-range__grid" aria-hidden="true">
        <i v-for="band in restDays" :key="`rest-${band.index}`" class="is-rest" :style="{ left: percent(band.index), width: percent(band.count) }" />
        <i v-for="tick in ticks" :key="tick.index" class="is-tick" :style="{ left: percent(tick.index) }" />
        <i v-if="hovered" class="is-hovered" :style="{ left: percent(hovered.index), width: percent(1) }" />
      </div>
      <template v-for="{ row, name, expansion } in projects" :key="row.id">
        <ActivityRangeRow
          class="is-project"
          :row="row"
          :count="count"
          :peak="peak"
          :running-index="row.running ? nowIndex : -1"
          :outputs="outputs"
          :describe="cell => describe(name, cell)"
          :data-range-project="row.id"
          @preview="(event, index) => preview(event, () => find(row.id, index))"
          @leave="leave"
          @drill="drill"
        >
          <button
            type="button"
            class="workbench-activity-link workbench-range__name"
            :aria-expanded="!!expansion"
            :data-linnya-tooltip="name"
            data-linnya-tooltip-truncated-only
            @click="emit('expand', row.id, expansion ? null : 'first')"
          ><ChevronIcon :direction="expansion ? 'down' : 'right'" aria-hidden="true" /><span>{{ name }}</span></button>
        </ActivityRangeRow>
        <ActivityRangeConversations
          v-if="expansion"
          :query="query"
          :project-id="row.id"
          :expansion="expansion"
          :count="count"
          :peak="peak"
          :now-index="nowIndex"
          :outputs="outputs"
          :describe="(name, cell) => describe(name, cell, true)"
          @open="target => emit('open', target)"
          @all="emit('expand', row.id, 'all')"
          @preview="preview"
          @leave="leave"
          @drill="drill"
        />
      </template>
    </div>
    <p v-if="silent" class="workbench-range__silent">{{ t('workbench.activity.silentProjects', { count: silent }) }}</p>
    <Teleport to="body">
      <DropdownPanel ref="detail" class="workbench-activity-detail" :show="!!hovered" :style="detailStyle" aria-hidden="true" data-testid="activity-detail">
        <template v-if="hovered">
          <strong>{{ hovered.when }}</strong>
          <span>{{ hovered.work }}</span>
          <span v-for="(doc, index) in hovered.outputs" :key="index" class="workbench-activity-detail__doc">
            <DocumentTextIcon />{{ stripDocumentExtension(doc.title) }}
          </span>
          <span v-if="hovered.more">{{ t('workbench.needs.deliverablesMore', { count: hovered.more }) }}</span>
        </template>
      </DropdownPanel>
    </Teleport>
  </div>
</template>

<script setup lang="ts">
import { computed, useTemplateRef } from 'vue';
import type {
  WorkbenchActivityCell, WorkbenchActivityTotals, WorkbenchActivityTotalsQuery, WorkbenchSummary,
} from '@app/schemas/workbench';
import { DropdownPanel } from '@linnya/renderer-ui';
import { ChevronIcon, DocumentTextIcon } from '@linnya/renderer-ui/icons';
import type { ActivityCellDetail } from '../definitions/activity';
import type { ActivityScale } from '../definitions/overviewDisplay';
import type { WorkbenchTarget } from '../definitions/workbenchPresentation';
import type { ActivityExpansion } from '../definitions/workbenchState';
import { activityRestDays } from '../functions/activityRange';
import { activityCellTitle, activityRangeTicks } from '../functions/activityRangeText';
import { activityDuration } from '../functions/activityTime';
import { stripDocumentExtension } from '../functions/overviewProjection';
import ActivityRangeConversations from './ActivityRangeConversations.vue';
import ActivityRangeRow from './ActivityRangeRow.vue';
import { useHoverDetail } from './useHoverDetail';
import { useWorkbenchLocalization } from './useWorkbenchLocalization';

const props = defineProps<{
  totals: WorkbenchActivityTotals;
  query: WorkbenchActivityTotalsQuery;
  scale: ActivityScale;
  summary: WorkbenchSummary;
  today: number;
  outputs: boolean;
  expanded: Readonly<Record<string, ActivityExpansion>>;
}>();
const emit = defineEmits<{ open: [target: WorkbenchTarget]; expand: [projectId: string, expansion: ActivityExpansion | null]; drill: [at: number] }>();
const { currentLocale, workbenchMessage: t } = useWorkbenchLocalization();

const edges = computed(() => props.totals.edges);
const count = computed(() => edges.value.length - 1);
const ticks = computed(() => activityRangeTicks(props.scale, edges.value, props.today, currentLocale.value));
// 一年的格子是整周，没有单独的周末。
const restDays = computed(() => props.scale === 'year' ? [] : activityRestDays(edges.value));
const peak = computed(() => Math.max(0, ...props.totals.rows.flatMap(row => row.cells.map(cell => cell.work_ms))));
const nowIndex = computed(() => edges.value.findIndex((edge, index) => {
  const next = edges.value[index + 1];
  return next !== undefined && edge <= props.totals.generated_at && props.totals.generated_at < next;
}));
const projects = computed(() => props.totals.rows.map(row => ({
  row, name: row.title ?? t('workbench.project.unread'), expansion: props.expanded[row.id],
})));
const silent = computed(() => {
  const worked = new Set(props.totals.rows.map(row => row.id));
  return props.summary.projects.filter(project => !worked.has(project.project_id)).length;
});

function percent(cells: number): string {
  return `${cells / count.value * 100}%`;
}
function cellTitle(index: number): string {
  const [from, to] = edges.value.slice(index, index + 2);
  return from === undefined || to === undefined ? '' : activityCellTitle(props.scale, from, to, props.today, currentLocale.value);
}
function workText(name: string, cell: WorkbenchActivityCell, conversation: boolean): string {
  return t(conversation ? 'workbench.activity.conversationCell' : 'workbench.activity.projectCell', {
    name, count: cell.conversation_count, duration: activityDuration(cell.work_ms, t),
  });
}
function describe(name: string, cell: WorkbenchActivityCell, conversation = false): string {
  const count = props.outputs ? cell.output_count : 0;
  return [cellTitle(cell.index), workText(name, cell, conversation), count && t('workbench.activity.outputs', { count })].filter(Boolean).join(' · ');
}

function find(id: string, index: number): ActivityCellDetail | null {
  const project = projects.value.find(({ row }) => row.id === id);
  const cell = project?.row.cells.find(item => item.index === index);
  return project && cell ? { name: project.name, cell } : null;
}
const { detail: hovered, style: detailStyle, preview, leave, clear } = useHoverDetail(
  useTemplateRef<InstanceType<typeof DropdownPanel>>('detail'),
  (find: () => ActivityCellDetail | null) => {
    const found = find();
    if (!found) return null;
    const { name, cell, conversation = false } = found;
    return {
      index: cell.index, when: cellTitle(cell.index), work: workText(name, cell, conversation),
      outputs: props.outputs ? cell.outputs : [], more: props.outputs ? cell.output_count - cell.outputs.length : 0,
    };
  },
);

function drill(index: number): void {
  const at = edges.value[index];
  clear();
  if (at !== undefined) emit('drill', at);
}
</script>

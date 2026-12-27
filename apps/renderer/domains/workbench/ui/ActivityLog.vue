<template>
  <div ref="log" class="workbench-log" data-testid="activity-log">
    <section v-for="day in sections" :key="day.from">
      <h2 class="workbench-group-title">
        {{ day.label }}<span v-if="counted" class="workbench-group-title__count">{{ day.rows.length }}</span>
      </h2>
      <div v-for="{ row, time, shown, more } in day.rows" :key="row.target.conversationId" class="workbench-log__row workbench-list-row">
        <time>{{ time }}</time>
        <div class="workbench-log__subject">
          <button
            type="button"
            class="workbench-activity-link workbench-log__name"
            :data-activity-conversation="row.target.conversationId"
            :data-linnya-tooltip="row.title"
            data-linnya-tooltip-truncated-only
            @click="emit('open', row.target)"
          >{{ row.title }}</button>
          <div v-if="shown.length" class="workbench-log__outputs">
            <button
              v-for="doc in shown"
              :key="doc.document_node_id"
              type="button"
              class="workbench-activity-link workbench-log__document"
              :data-linnya-tooltip="doc.title"
              data-linnya-tooltip-truncated-only
              :data-activity-output="doc.document_node_id"
              @click="openDocument(row, doc)"
            >
              <DocumentTextIcon aria-hidden="true" /><span>{{ stripDocumentExtension(doc.title) }}</span>
            </button>
            <CustomSelect
              v-if="more.length"
              class="workbench-log__more"
              :class-names="{ trigger: 'workbench-log__more-trigger' }"
              semantic-role="menu"
              variant="minimal"
              min-width="144px"
              hide-arrow
              :bordered="false"
              :model-value="null"
              :options="more"
              :trigger-aria-label="t('workbench.needs.deliverablesMore', { count: more.length })"
              @update:model-value="id => selectOutput(row, id)"
            >
              <template #selected-value>+{{ more.length }}</template>
            </CustomSelect>
          </div>
        </div>
        <span class="workbench-log__project" :data-linnya-tooltip="row.project" data-linnya-tooltip-truncated-only>{{ row.project }}</span>
        <span class="workbench-log__state" :class="`is-${row.status}`">
          <LinnyaLoadingIcon v-if="row.status === 'running'" />
          <template v-if="row.status !== 'completed'">{{ activityStateText(row.status, t) }}</template>
        </span>
        <span class="workbench-log__duration">{{ activityDuration(row.work, t) }}</span>
      </div>
    </section>
  </div>
</template>

<script setup lang="ts">
import { computed, useTemplateRef } from 'vue';
import { useElementSize } from '@vueuse/core';
import { formatCalendarDay } from '@app/localization';
import { CustomSelect } from '@linnya/renderer-ui';
import { DocumentTextIcon, LinnyaLoadingIcon } from '@linnya/renderer-ui/icons';
import type { ActivityDay, ActivityDocument, ActivityRow } from '../definitions/activity';
import type { WorkbenchTarget } from '../definitions/workbenchPresentation';
import { activityDayText } from '../functions/activityRangeText';
import { activityEndText, activityStateText } from '../functions/activityText';
import { activityDuration } from '../functions/activityTime';
import { stripDocumentExtension } from '../functions/overviewProjection';
import { useWorkbenchLocalization } from './useWorkbenchLocalization';

const props = defineProps<{ days: readonly ActivityDay[]; counted: boolean; now: number; outputs: boolean }>();
const emit = defineEmits<{ open: [target: WorkbenchTarget] }>();
const { workbenchMessage: t, currentLocale } = useWorkbenchLocalization();
const { width } = useElementSize(useTemplateRef('log'));
const sections = computed(() => props.days.map(day => {
  const { relative } = formatCalendarDay(day.from, props.now, currentLocale.value);
  const limit = width.value < 760 ? 1 : 2;
  return {
    from: day.from, label: relative || activityDayText(day.from, props.now, currentLocale.value),
    rows: day.rows.map(row => ({
      row,
      time: activityEndText(day, row, t),
      shown: props.outputs ? row.outputs.slice(0, limit) : [],
      more: props.outputs ? row.outputs.slice(limit).map(doc => ({ value: doc.document_node_id, text: doc.title })) : [],
    })),
  };
}));

function selectOutput(row: ActivityRow, id: string): void {
  const chosen = row.outputs.find(doc => doc.document_node_id === id);
  if (chosen) openDocument(row, chosen);
}
function openDocument(row: ActivityRow, doc: ActivityDocument): void {
  emit('open', { kind: 'document', projectId: row.target.projectId, documentId: doc.document_node_id, title: doc.title });
}
</script>

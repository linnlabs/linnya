<!-- 列表和卡片是同一个项目入口，打开项目与新建对话在详情面板里。 -->
<template>
  <button
    type="button"
    class="workbench-project"
    :class="cards ? 'workbench-project--card' : 'workbench-list-row'"
    data-testid="workbench-project"
    :data-project-id="entry.project.project_id"
    :data-overview-id="entry.project.project_id"
    :aria-current="selected ? 'true' : undefined"
    :data-linnya-tooltip="tooltip"
    @click="emit('inspect')"
  >
    <span class="workbench-project__head">
      <OverviewProgressRing v-if="info.ready" :ratio="info.ready.ratio" :health="entry.health" />
      <FolderIcon v-else class="workbench-project__folder" aria-hidden="true" />
      <span class="workbench-project__name"><MiddleTruncateText :text="entry.project.name" /></span>
      <span class="workbench-project__status">
        <span v-if="cards && statusAge" class="workbench-project__age">{{ statusAge }}</span>
        <OverviewStatusBadge v-if="entry.health" :health="entry.health" />
      </span>
    </span>
    <template v-if="!compact">
      <span v-if="fields.headline" class="workbench-project__headline" :class="{ 'is-empty': !entry.health }">
        <span class="workbench-project__headline-text">{{ info.headline }}</span>
        <span v-if="!cards && statusAge" class="workbench-project__age">{{ statusAge }}</span>
      </span>
      <span class="workbench-project__facts">
        <span
          v-if="info.tasksUnread"
          class="workbench-project__unread"
          :class="{ 'has-due': fields.due, 'has-count': fields.count }"
          data-testid="workbench-task-state"
          :data-linnya-tooltip="unavailableText"
        >{{ unavailableText }}</span>
        <template v-else>
          <span v-if="fields.count && (!cards || info.count)" class="workbench-project__count">
            {{ cards && info.ready ? t('workbench.project.progressRatio', { done: info.ready.done, total: info.ready.total }) : info.count }}
          </span>
          <span v-if="fields.due && (!cards || info.due)" class="workbench-project__due" :class="{ 'is-overdue': info.overdue }">
            {{ info.due }}
          </span>
        </template>
        <span v-if="fields.needs && (!cards || info.pending)" class="workbench-project__pending">{{ info.pending }}</span>
        <span v-if="fields.updated" class="workbench-project__updated">{{ updated }}</span>
      </span>
      <span v-if="fields.running" class="workbench-project__running">
        <LinnyaLoadingIcon v-if="entry.runningTitle" color="currentColor" aria-hidden="true" />
        <span>{{ info.running || (cards ? t('workbench.project.idle') : '') }}</span>
      </span>
    </template>
  </button>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { useHistoryTime } from '@app/localization';
import { MiddleTruncateText } from '@linnya/renderer-ui';
import { FolderIcon, LinnyaLoadingIcon } from '@linnya/renderer-ui/icons';
import type { OverviewDisplay } from '../definitions/overviewDisplay';
import type { OverviewProjectItem } from '../definitions/overviewProjection';
import { projectDisplay } from '../functions/projectDisplay';
import OverviewProgressRing from './OverviewProgressRing.vue';
import OverviewStatusBadge from './OverviewStatusBadge.vue';
import { useTasksUnavailableText } from './useTasksUnavailableText';
import { useWorkbenchLocalization } from './useWorkbenchLocalization';
import { useWorkbenchStale } from './useWorkbenchStale';
import { useWorkbenchUnavailable } from './useWorkbenchUnavailable';

const props = defineProps<{
  entry: OverviewProjectItem;
  fields: OverviewDisplay['projects']['fields'];
  cards: boolean;
  compact: boolean;
  selected: boolean;
}>();
const emit = defineEmits<{ inspect: [] }>();
const { workbenchMessage: t } = useWorkbenchLocalization();
const { historyTime } = useHistoryTime();
const unavailableText = useTasksUnavailableText();
const unavailable = useWorkbenchUnavailable();
const stale = useWorkbenchStale();
const info = computed(() => projectDisplay(props.entry, props.fields, unavailable.value, stale.value, t));
const statusAge = computed(() => props.entry.staleStatusDays === null
  ? null : t('workbench.status.staleDays', { days: props.entry.staleStatusDays }));
const updated = computed(() => historyTime(props.entry.project.last_active_at));
const tooltip = computed(() => [
  props.entry.project.name,
  props.fields.headline && info.value.headline,
  props.fields.needs && info.value.pending,
  props.fields.running && info.value.running,
  props.fields.updated && updated.value,
].filter(Boolean).join(' · '));
</script>

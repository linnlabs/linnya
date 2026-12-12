<script setup lang="ts">
import type { ProjectOverviewPageHost } from '@plugin/renderer/pluginContribution';
import { useLocalization } from '@app/localization';
import { gridMessage } from '../localization/messages';
import {
  isManagementCreateMessageKey,
  resolveManagementCreateMessage,
} from './managementMessages';
import ProjectManagementView from './ProjectManagementView.vue';
import { useProjectManagement } from './useProjectManagement';

const props = defineProps<{ projectId: string; host: ProjectOverviewPageHost }>();
const {
  ready,
  error,
  filter,
  counts,
  tables,
  taskTotal,
  physicalBodyHeight,
  visibleSlots,
  canCreateTable,
  setFilter,
  setViewportElement,
  onViewportScroll,
  onViewportWheel,
  open,
  createTable,
  historyTime,
  historyDateTime,
} = useProjectManagement(props);

const { t, currentLocale } = useLocalization();
const label = (key: string) =>
  isManagementCreateMessageKey(key)
    ? resolveManagementCreateMessage(key, currentLocale.value)
    : t(gridMessage(`base.management.${key}`));
const creatorText = (creatorKey: string) => t(gridMessage(creatorKey));
</script>

<template>
  <ProjectManagementView
    :ready="ready"
    :error="error"
    :filter="filter"
    :counts="counts"
    :tables="tables"
    :task-total="taskTotal"
    :physical-body-height="physicalBodyHeight"
    :visible-slots="visibleSlots"
    :can-create-table="canCreateTable"
    :on-create-table="createTable"
    :label="label"
    :creator-text="creatorText"
    :history-time="historyTime"
    :history-date-time="historyDateTime"
    @update:filter="setFilter"
    @open="open"
    @viewport-element="setViewportElement"
    @viewport-scroll="onViewportScroll"
    @viewport-wheel="onViewportWheel"
  />
</template>

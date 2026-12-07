<script setup lang="ts">
import { computed } from 'vue';
import type { ProjectOverviewPageHost } from '@plugin/renderer/pluginContribution';
import { useLocalization } from '@app/localization';
import { formatHistoryDateTime, formatHistoryTime } from '@app/schemas';
import { PageSectionHeader, SegmentedTabs } from '@linnya/renderer-ui';
import { gridMessage } from '../localization/messages';
import { useProjectManagement } from './useProjectManagement';
import {
  managementFilters,
  pendingManagementText,
  presentTable,
  tableDisplayName,
} from './managementPresentation';
const props = defineProps<{ projectId: string; host: ProjectOverviewPageHost }>();
const { page, error, filter, setFilter, counts, tasks, open } = useProjectManagement(props);
const { t, currentLocale } = useLocalization();
// 插件的宿主合同还没开放 useHistoryTime，先直接用同一套格式规则；相对时间随数据刷新而更新。
const historyTime = (value: number) => formatHistoryTime(value, { locale: currentLocale.value });
const historyDateTime = (value: number) =>
  formatHistoryDateTime(value, { locale: currentLocale.value });
const label = (key: string) => t(gridMessage(`base.management.${key}`));
const filterTabs = computed(() =>
  managementFilters.map(id => ({ id, label: label(id), count: counts.value[id] }))
);
const tables = computed(() => page.value?.tables.map(presentTable) ?? []);
const taskColumns = ['task', 'table', 'status', 'assignee', 'due', 'note'] as const;
const tableColumns = ['table', 'total', 'progress', 'doing', 'waiting', 'updated', 'creator'];
const numericColumns = new Set(['total', 'doing', 'waiting']);
</script>
<template>
  <section class="base-management">
    <div class="base-management__content">
      <p v-if="error" class="base-management__error" role="alert">{{ error }}</p>
      <template v-if="page">
        <PageSectionHeader :title="label('tasks')" :heading-level="2" title-size="compact">
          <template #tabs>
            <SegmentedTabs
              :model-value="filter"
              :tabs="filterTabs"
              :aria-label="label('status')"
              @update:model-value="setFilter"
            />
          </template>
        </PageSectionHeader>
        <p v-if="!tasks.length" class="base-management__empty">
          {{ filter === 'waiting' ? t(pendingManagementText.noWaiting) : label('noTasks') }}
        </p>
        <div
          v-else
          class="base-management__table base-management__table--tasks"
          role="table"
          :aria-label="label('tasks')"
        >
          <div class="base-management__header" role="row">
            <span
              v-for="key in taskColumns"
              :key="key"
              class="base-management__cell"
              role="columnheader"
              >{{ label(key) }}</span
            >
          </div>
          <div role="rowgroup">
            <div
              v-for="task in tasks"
              :key="task.rowId"
              class="base-management__row"
              role="row"
              tabindex="0"
              @click="open(task.tableId, task.table, task.rowId)"
              @keydown.enter.self.prevent="open(task.tableId, task.table, task.rowId)"
              @keydown.space.self.prevent="open(task.tableId, task.table, task.rowId)"
            >
              <span class="base-management__cell base-management__cell--name" role="cell">{{
                task.title
              }}</span>
              <span class="base-management__cell" role="cell">{{
                tableDisplayName(task.table)
              }}</span>
              <span class="base-management__cell" role="cell">{{ task.status }}</span>
              <span class="base-management__cell" role="cell">{{ task.assignee }}</span>
              <span class="base-management__cell base-management__cell--muted" role="cell">{{
                task.due
              }}</span>
              <span class="base-management__cell base-management__cell--muted" role="cell">{{
                task.note
              }}</span>
            </div>
          </div>
        </div>

        <PageSectionHeader
          class="base-management__section"
          :title="label('tables')"
          :heading-level="2"
          title-size="compact"
        />
        <p v-if="!tables.length" class="base-management__empty">
          {{ t(pendingManagementText.noTables) }}
        </p>
        <div
          v-else
          class="base-management__table base-management__table--tables"
          role="table"
          :aria-label="label('tables')"
        >
          <div class="base-management__header" role="row">
            <span
              v-for="key in tableColumns"
              :key="key"
              class="base-management__cell"
              :class="{ 'base-management__cell--numeric': numericColumns.has(key) }"
              role="columnheader"
              >{{ label(key) }}</span
            >
          </div>
          <div role="rowgroup">
            <div
              v-for="table in tables"
              :key="table.id"
              class="base-management__row"
              role="row"
              tabindex="0"
              @click="open(table.id, table.name)"
              @keydown.enter.self.prevent="open(table.id, table.name)"
              @keydown.space.self.prevent="open(table.id, table.name)"
            >
              <span class="base-management__cell base-management__cell--name" role="cell">{{
                table.displayName
              }}</span>
              <span class="base-management__cell base-management__cell--numeric" role="cell">{{
                table.total
              }}</span>
              <span class="base-management__cell" role="cell">
                <template v-if="table.progress"
                  >{{ table.progress.percent
                  }}<span class="base-management__ratio">{{ table.progress.ratio }}</span></template
                >
              </span>
              <span class="base-management__cell base-management__cell--numeric" role="cell">{{
                table.doing
              }}</span>
              <span class="base-management__cell base-management__cell--numeric" role="cell">{{
                table.waiting
              }}</span>
              <span
                class="base-management__cell base-management__cell--muted"
                role="cell"
                :title="table.updated === null ? undefined : historyDateTime(table.updated)"
                >{{ table.updated === null ? '' : historyTime(table.updated) }}</span
              >
              <span class="base-management__cell base-management__cell--muted" role="cell">{{
                table.creator ? t(gridMessage(table.creator)) : ''
              }}</span>
            </div>
          </div>
        </div>
      </template>
    </div>
  </section>
</template>

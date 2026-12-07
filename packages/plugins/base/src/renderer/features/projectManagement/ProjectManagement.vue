<script setup lang="ts">
import type { ProjectOverviewPageHost } from '@plugin/renderer/pluginContribution';
import { useLocalization } from '@app/localization';
import { CustomSelect, BaseButton } from '@linnya/renderer-ui';
import { gridMessage } from '../localization/messages';
import { useProjectManagement } from './useProjectManagement';
const props = defineProps<{ projectId: string; host: ProjectOverviewPageHost }>();
const { page, error, filter, tasks, open } = useProjectManagement(props);
const { t } = useLocalization();
const label = (key: string) => t(gridMessage(`base.management.${key}`));
const statuses = ['waiting', 'all', 'todo', 'doing', 'review', 'done', 'canceled'];
</script>
<template>
  <section class="base-management">
    <p v-if="error" role="alert">{{ error }}</p>
    <template v-if="page">
      <h3>{{ label('tasks') }}</h3>
      <CustomSelect
        v-model="filter"
        :aria-label="label('status')"
        :options="statuses.map(value => ({ value, label: label(value) }))"
      />
      <p v-if="!tasks.length">{{ label('noTasks') }}</p>
      <table v-else>
        <thead>
          <tr>
            <th v-for="key in ['task', 'table', 'status', 'assignee', 'due', 'note']" :key="key">
              {{ label(key) }}
            </th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="task in tasks" :key="task.rowId">
            <td>
              <BaseButton variant="ghost" @click="open(task.tableId, task.table, task.rowId)">{{
                task.title
              }}</BaseButton>
            </td>
            <td>{{ task.table }}</td>
            <td>{{ task.status }}</td>
            <td>{{ task.assignee }}</td>
            <td>{{ task.due }}</td>
            <td>{{ task.note }}</td>
          </tr>
        </tbody>
      </table>
      <h3>{{ label('tables') }}</h3>
      <table>
        <thead>
          <tr>
            <th
              v-for="key in [
                'table',
                'total',
                'progress',
                'doing',
                'waiting',
                'updated',
                'creator',
              ]"
              :key="key"
            >
              {{ label(key) }}
            </th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="table in page.tables" :key="table.id">
            <td>
              <BaseButton variant="ghost" @click="open(table.id, table.name)">{{
                table.name
              }}</BaseButton>
            </td>
            <td>{{ table.total }}</td>
            <td>{{ table.done === null ? '' : `${table.done}/${table.total}` }}</td>
            <td>{{ table.doing }}</td>
            <td>{{ table.waiting }}</td>
            <td>{{ table.updated === null ? '—' : new Date(table.updated).toLocaleString() }}</td>
            <td>{{ table.creator ?? '—' }}</td>
          </tr>
        </tbody>
      </table></template
    >
  </section>
</template>
<style scoped>
.base-management {
  padding: 1rem;
  overflow: auto;
}
.base-management table {
  width: 100%;
  border-collapse: collapse;
  text-align: start;
}
.base-management th,
.base-management td {
  padding: 0.4rem;
  text-align: start;
  border-bottom: 1px solid var(--border-color);
}
.base-management h3 {
  margin: 1rem 0 0.5rem;
}
</style>

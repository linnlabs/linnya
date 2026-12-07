<script setup lang="ts">
import { PageSectionHeader, SegmentedTabs } from '@linnya/renderer-ui';
import { computed, ref, watch } from 'vue';
import {
  managementFilters,
  type ManagementFilter,
  type ManagementFilterCounts,
  type PresentedManagementTable,
} from './managementPresentation';
import type { VirtualManagementTaskSlot } from './useManagementTaskWindow';

const props = defineProps<{
  ready: boolean;
  error: string;
  filter: ManagementFilter;
  counts: Readonly<ManagementFilterCounts>;
  tables: readonly PresentedManagementTable[];
  taskTotal: number;
  physicalBodyHeight: number;
  visibleSlots: readonly VirtualManagementTaskSlot[];
  label: (key: string) => string;
  creatorText: (creatorKey: string) => string;
  historyTime: (value: number | null | undefined) => string;
  historyDateTime: (value: number | null | undefined) => string;
}>();

const emit = defineEmits<{
  'update:filter': [value: string];
  open: [id: string, name: string, rowId?: string];
  'viewport-element': [el: HTMLDivElement | null];
  'viewport-scroll': [];
  'viewport-wheel': [event: WheelEvent];
}>();

const taskViewportEl = ref<HTMLDivElement | null>(null);

watch(
  taskViewportEl,
  el => {
    emit('viewport-element', el);
  },
  { immediate: true }
);

const filterTabs = computed(() =>
  managementFilters.map(id => ({ id, label: props.label(id), count: props.counts[id] }))
);

const taskColumns = ['task', 'table', 'status', 'assignee', 'due', 'note'] as const;
const tableColumns = ['table', 'total', 'progress', 'doing', 'waiting', 'updated', 'creator'];
const numericColumns = new Set(['total', 'doing', 'waiting']);
</script>

<template>
  <section class="base-management">
    <div class="base-management__content">
      <p v-if="error" class="base-management__error" role="alert">{{ error }}</p>
      <template v-if="ready">
        <PageSectionHeader :title="label('tasks')" :heading-level="2" title-size="compact">
          <template #tabs>
            <SegmentedTabs
              :model-value="filter"
              :tabs="filterTabs"
              :aria-label="label('status')"
              @update:model-value="emit('update:filter', $event)"
            />
          </template>
        </PageSectionHeader>
        <p v-if="taskTotal === 0" class="base-management__empty">
          {{ filter === 'waiting' ? label('noWaiting') : label('noTasks') }}
        </p>
        <div
          v-else
          class="base-management__table base-management__table--tasks"
          role="table"
          :aria-label="label('tasks')"
          :aria-rowcount="taskTotal + 1"
        >
          <div class="base-management__header" role="row" aria-rowindex="1">
            <span
              v-for="key in taskColumns"
              :key="key"
              class="base-management__cell"
              role="columnheader"
              >{{ label(key) }}</span
            >
          </div>
          <div
            ref="taskViewportEl"
            class="base-management__task-viewport"
            data-management-task-viewport="true"
            @scroll.passive="emit('viewport-scroll')"
            @wheel="emit('viewport-wheel', $event)"
          >
            <div
              class="base-management__task-canvas"
              role="rowgroup"
              :style="{ height: `${physicalBodyHeight}px` }"
            >
              <template v-for="slot in visibleSlots" :key="slot.index">
                <div
                  v-if="slot.task"
                  class="base-management__row base-management__row--virtual"
                  role="row"
                  :aria-rowindex="slot.index + 2"
                  :data-management-row-index="slot.index"
                  tabindex="0"
                  :style="{ transform: `translateY(${slot.top}px)` }"
                  @click="emit('open', slot.task.tableId, slot.task.table, slot.task.rowId)"
                  @keydown.enter.self.prevent="
                    emit('open', slot.task.tableId, slot.task.table, slot.task.rowId)
                  "
                  @keydown.space.self.prevent="
                    emit('open', slot.task.tableId, slot.task.table, slot.task.rowId)
                  "
                >
                  <span class="base-management__cell base-management__cell--name" role="cell">{{
                    slot.task.title
                  }}</span>
                  <span class="base-management__cell" role="cell">{{ slot.task.tableLabel }}</span>
                  <span class="base-management__cell" role="cell">{{ slot.task.status }}</span>
                  <span class="base-management__cell" role="cell">{{ slot.task.assignee }}</span>
                  <span class="base-management__cell base-management__cell--muted" role="cell">{{
                    slot.task.due
                  }}</span>
                  <span class="base-management__cell base-management__cell--muted" role="cell">{{
                    slot.task.note
                  }}</span>
                </div>
                <div
                  v-else
                  class="base-management__row base-management__row--virtual base-management__row--pending"
                  role="row"
                  aria-busy="true"
                  :aria-rowindex="slot.index + 2"
                  :data-management-row-index="slot.index"
                  data-management-row-pending="true"
                  :style="{ transform: `translateY(${slot.top}px)` }"
                >
                  <span class="base-management__cell" role="cell">
                    <span class="base-management__skeleton" />
                  </span>
                  <span class="base-management__cell" role="cell">
                    <span class="base-management__skeleton base-management__skeleton--short" />
                  </span>
                  <span class="base-management__cell" role="cell">
                    <span class="base-management__skeleton base-management__skeleton--short" />
                  </span>
                  <span class="base-management__cell" role="cell">
                    <span class="base-management__skeleton base-management__skeleton--short" />
                  </span>
                  <span class="base-management__cell" role="cell">
                    <span class="base-management__skeleton base-management__skeleton--short" />
                  </span>
                  <span class="base-management__cell" role="cell">
                    <span class="base-management__skeleton" />
                  </span>
                </div>
              </template>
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
          {{ label('noTables') }}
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
              @click="emit('open', table.id, table.name)"
              @keydown.enter.self.prevent="emit('open', table.id, table.name)"
              @keydown.space.self.prevent="emit('open', table.id, table.name)"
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
                table.creator ? creatorText(table.creator) : ''
              }}</span>
            </div>
          </div>
        </div>
      </template>
    </div>
  </section>
</template>

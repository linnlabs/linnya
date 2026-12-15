<script setup lang="ts">
import {
  BaseButton,
  CustomTextInput,
  Modal,
  PageSectionHeader,
  SegmentedTabs,
  SkeletonBlock,
  SkeletonRows,
} from '@linnya/renderer-ui';
import { AddIcon } from '@linnya/renderer-ui/icons';
import { computed, nextTick, ref, watch } from 'vue';
import {
  MANAGEMENT_CREATE_MESSAGES_ZH,
  type ManagementCreateMessageKey,
} from './managementMessages';
import {
  managementFilters,
  type ManagementFilter,
  type ManagementFilterCounts,
  type PresentedManagementTable,
} from './managementPresentation';
import type { VirtualManagementTaskSlot } from './useManagementTaskWindow';
import type { CreateProjectTableOutcome } from './useProjectManagementState';

const props = defineProps<{
  ready: boolean;
  error: string;
  filter: ManagementFilter;
  counts: Readonly<ManagementFilterCounts>;
  tables: readonly PresentedManagementTable[];
  taskTotal: number;
  physicalBodyHeight: number;
  visibleSlots: readonly VirtualManagementTaskSlot[];
  canCreateTable?: boolean;
  onCreateTable?: (name: string) => Promise<CreateProjectTableOutcome>;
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

const createDialogOpen = ref(false);
const createTableName = ref('');
const createTableBusy = ref(false);
const createTableError = ref<string | null>(null);
const createNameInputRef = ref<{ focus: () => void } | null>(null);

function createLabel(key: ManagementCreateMessageKey): string {
  const resolved = props.label(key);
  if (!resolved || resolved === key || resolved === `base.management.${key}`) {
    return MANAGEMENT_CREATE_MESSAGES_ZH[key];
  }
  return resolved;
}

function openCreateDialog(): void {
  if (!props.canCreateTable || !props.onCreateTable) return;
  createTableName.value = '';
  createTableError.value = null;
  createDialogOpen.value = true;
  void nextTick(() => {
    createNameInputRef.value?.focus();
  });
}

function closeCreateDialog(): void {
  if (createTableBusy.value) return;
  createDialogOpen.value = false;
  createTableError.value = null;
}

async function submitCreateTable(): Promise<void> {
  if (!props.onCreateTable || createTableBusy.value) return;
  const trimmed = createTableName.value.trim();
  if (!trimmed) {
    createTableError.value = createLabel('newTableNameRequired');
    return;
  }
  createTableBusy.value = true;
  createTableError.value = null;
  try {
    const outcome = await props.onCreateTable(trimmed);
    if (!outcome.ok) {
      createTableError.value = outcome.message;
      return;
    }
    createDialogOpen.value = false;
    createTableName.value = '';
  } finally {
    createTableBusy.value = false;
  }
}
</script>

<template>
  <section class="base-management">
    <div class="base-management__content">
      <p v-if="error" class="base-management__error" role="alert">{{ error }}</p>
      <template v-if="ready">
        <PageSectionHeader :title="label('tasks')" :heading-level="2" title-size="compact">
          <template #tabs>
            <div class="base-management__status-tabs">
              <SegmentedTabs
                :model-value="filter"
                :tabs="filterTabs"
                :aria-label="label('status')"
                @update:model-value="emit('update:filter', $event)"
              />
            </div>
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
              :data-linnya-tooltip="label(key)"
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
                  <!--
                    卡住的标记跟在任务名后面：980 宽时状态列只有七十多像素，放在状态后面会被截掉；
                    任务名可截断，标记不收缩。
                  -->
                  <span
                    class="base-management__cell base-management__cell--name base-management__cell--with-badge"
                    role="cell"
                  >
                    <span class="base-management__cell-text">{{ slot.task.title }}</span>
                    <span
                      v-if="slot.task.stranded"
                      class="base-management__stranded"
                      :data-management-stranded="slot.task.stranded"
                      :data-linnya-tooltip="label(`stranded.${slot.task.stranded}Hint`)"
                    >
                      {{ label(`stranded.${slot.task.stranded}`) }}
                    </span>
                  </span>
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
                    <SkeletonBlock width="68%" height="12px" />
                  </span>
                  <span class="base-management__cell" role="cell">
                    <SkeletonBlock width="44%" height="12px" />
                  </span>
                  <span class="base-management__cell" role="cell">
                    <SkeletonBlock width="44%" height="12px" />
                  </span>
                  <span class="base-management__cell" role="cell">
                    <SkeletonBlock width="44%" height="12px" />
                  </span>
                  <span class="base-management__cell" role="cell">
                    <SkeletonBlock width="44%" height="12px" />
                  </span>
                  <span class="base-management__cell" role="cell">
                    <SkeletonBlock width="68%" height="12px" />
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
        >
          <template v-if="canCreateTable && onCreateTable" #actions>
            <BaseButton
              variant="secondary"
              size="sm"
              data-management-create-table="true"
              @click="openCreateDialog"
            >
              <template #icon><AddIcon /></template>
              {{ createLabel('newTable') }}
            </BaseButton>
          </template>
        </PageSectionHeader>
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
              :data-linnya-tooltip="label(key)"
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
                :data-linnya-tooltip="
                  table.updated === null ? undefined : historyDateTime(table.updated)
                "
                >{{ table.updated === null ? '' : historyTime(table.updated) }}</span
              >
              <span class="base-management__cell base-management__cell--muted" role="cell">{{
                table.creator ? creatorText(table.creator) : ''
              }}</span>
            </div>
          </div>
        </div>
      </template>
      <SkeletonRows
        v-else-if="!error"
        class="base-management__loading"
        :label="label('tasks')"
        :rows="6"
      />
    </div>

    <Modal
      :is-visible="createDialogOpen"
      :title="createLabel('newTableTitle')"
      width="400px"
      @close="closeCreateDialog"
    >
      <form
        class="base-management__create-form"
        data-management-create-dialog="true"
        @submit.prevent="void submitCreateTable()"
      >
        <label class="base-management__create-field">
          <span class="base-management__create-label">{{ createLabel('newTableNameLabel') }}</span>
          <CustomTextInput
            control-class="base-table-text-control"
            ref="createNameInputRef"
            :model-value="createTableName"
            :placeholder="createLabel('newTableNamePlaceholder')"
            :disabled="createTableBusy"
            data-management-create-name-input="true"
            @update:model-value="
              val => {
                createTableName = val;
                if (createTableError) createTableError = null;
              }
            "
          />
        </label>
        <p
          v-if="createTableError"
          class="base-management__create-error"
          role="alert"
          data-management-create-error="true"
        >
          {{ createTableError }}
        </p>
        <div class="base-management__create-actions">
          <BaseButton
            variant="ghost"
            size="sm"
            :disabled="createTableBusy"
            data-management-create-cancel="true"
            @click="closeCreateDialog"
          >
            {{ createLabel('newTableCancel') }}
          </BaseButton>
          <BaseButton
            type="submit"
            variant="primary"
            size="sm"
            :disabled="createTableBusy"
            data-management-create-submit="true"
          >
            {{ createTableBusy ? createLabel('newTableCreating') : createLabel('newTableConfirm') }}
          </BaseButton>
        </div>
      </form>
    </Modal>
  </section>
</template>

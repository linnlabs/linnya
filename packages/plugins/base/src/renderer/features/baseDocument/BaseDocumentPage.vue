<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue';
import { useLocalization } from '@app/localization';
import { CloseIcon, MoreIcon } from '@linnya/renderer-ui/icons';
import {
  AlertDialog,
  CustomCheckbox,
  BaseDropdown,
  IconButton,
  NotificationBar,
  DROPDOWN_SURFACE_CLASSES,
} from '@linnya/renderer-ui';
import { baseText, gridMessage } from '../localization/messages';
import TableViewActions from './TableViewActions.vue';
import CsvTransfer from '../csv/CsvTransfer.vue';
import BaseTable from './BaseTable.vue';
import { useTableView } from './useTableView';
const csv = shallowRef<InstanceType<typeof CsvTransfer> | null>(null);
const viewActions = shallowRef<InstanceType<typeof TableViewActions> | null>(null);
const table = shallowRef<InstanceType<typeof BaseTable> | null>(null);
const { t } = useLocalization();
const {
  openModelSettings,
  tabs,
  selected,
  projection,
  openedRowId,
  windowRevision,
  reviewRevision,
  setEditing,
  error,
  tableRows,
  editorRegistry,
  actionError,
  clearActionError,
  toolbarFilter,
  pendingStatusChange,
} = useTableView();
// 与放回待办的确认框一致：默认不停，每次打开重新从不勾选开始。
const stopStatusChangeRun = ref(false);
watch(pendingStatusChange, () => {
  stopStatusChangeRun.value = false;
});
const statusChangeTarget = computed(() => {
  const pending = pendingStatusChange.value;
  return pending?.status || t(baseText('base.grid.task.statusChangeCleared'));
});
const floatingError = computed(() => error.value || actionError.value || viewActions.value?.error || '');
function dismissFloatingError() {
  clearActionError();
  viewActions.value?.clearError();
}
</script>
<template>
  <section v-if="projection" class="base-document" @mousedown.left.self="table?.dismissCellSelection()">
    <header class="base-document__tabs" @mousedown.left.self="table?.dismissCellSelection()">
      <TableViewActions
        ref="viewActions"
        @mousedown.left.self="table?.dismissCellSelection()"
        :key="projection.table.containerId"
        :target="projection.actionTarget"
        :views="tabs"
        :active-view-id="projection.id"
        @select="selected = $event"
      />
      <BaseDropdown class="base-document__more">
        <template #trigger="{ toggle, isOpen }"
          ><IconButton
            :label="t(baseText('base.document.more'))"
            :aria-expanded="isOpen"
            @click="toggle"
            ><MoreIcon /></IconButton
        ></template>
        <template #content="{ isOpen, close }">
          <!-- CSV 进度和弹窗属于同一会话；收起入口时保留组件，弹窗由它传送到宿主浮层。 -->
          <div
            v-show="isOpen"
            :class="[
              DROPDOWN_SURFACE_CLASSES.root,
              DROPDOWN_SURFACE_CLASSES.panel,
              'base-document__csv-menu',
            ]"
            @click="close()"
          >
            <CsvTransfer
              ref="csv"
              :key="projection.table.containerId"
              :container-id="projection.table.containerId"
              :view-id="projection.id"
            />
          </div>
        </template>
      </BaseDropdown>
    </header>
    <BaseTable
      ref="table"
      :key="projection.table.containerId"
      :initial-row-id="openedRowId"
      :view="projection.view"
      :auto-cover="projection.autoCover"
      :toolbar-filter="toolbarFilter"
      @open-model-settings="openModelSettings"
      @import-csv="csv?.openImport()"
      @settings="projection.saveSettings"
      :table="projection.table"
      :window-revision="windowRevision"
      :review-revision="reviewRevision"
      @editing="setEditing"
      :columns="projection.columns"
      :table-rows="tableRows"
      :editor-registry="editorRegistry"
      :row-height="projection.rowHeight"
      :empty-text="t(baseText('base.document.empty'))"
    />
    <AlertDialog
      v-if="pendingStatusChange"
      :visible="true"
      :is-confirmation="true"
      :is-dangerous-action="true"
      default-action="cancel"
      :title="pendingStatusChange.batchCount ? t({ ...baseText('base.grid.task.batchEndTitle'), params: { count: pendingStatusChange.batchCount } }) : t({ ...baseText('base.grid.task.statusChangeTitle'), params: { status: statusChangeTarget, claimant: pendingStatusChange.claimant } })"
      :message="t(baseText(pendingStatusChange.batchCount ? 'base.grid.task.batchEndMessage' : 'base.grid.task.statusChangeMessage'))"
      :confirm-text="pendingStatusChange.batchCount ? t(baseText('base.grid.task.batchEndConfirm')) : t({ ...baseText('base.grid.task.statusChangeConfirm'), params: { status: statusChangeTarget } })"
      :cancel-text="t(baseText('base.grid.task.cancel'))"
      data-task-status-change-dialog="true"
      @confirm="pendingStatusChange.resolve({ stopActiveRun: stopStatusChangeRun })"
      @cancel="pendingStatusChange.resolve(null)"
      @close="pendingStatusChange.resolve(null)"
    >
      <CustomCheckbox v-model="stopStatusChangeRun" data-task-stop-run="true">
        {{ t(baseText('base.grid.task.stopActiveRun')) }}
      </CustomCheckbox>
    </AlertDialog>
    <div v-if="floatingError" class="base-table__floating-notice-layer">
      <NotificationBar
        :visible="true"
        :message="floatingError"
        type="error"
        position="container"
        :right="16"
      >
        <template #actions>
          <IconButton
            size="xs"
            variant="ghost"
            :label="t(gridMessage('base.grid.action.close'))"
            data-document-notice-dismiss="true"
            @click="dismissFloatingError"
          >
            <CloseIcon />
          </IconButton>
        </template>
      </NotificationBar>
    </div>
  </section>
</template>

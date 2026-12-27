<script setup lang="ts">
import { computed, ref, shallowRef, watch, type CSSProperties } from 'vue';
import { useLocalization } from '@app/localization';
import { MoreIcon } from '@linnya/renderer-ui/icons';
import {
  AlertDialog,
  CustomCheckbox,
  CustomSelect,
  DropdownTransition,
  IconButton,
  rendererUiOverlayLayer,
  useAnchoredPosition,
  type CustomSelectOption,
} from '@linnya/renderer-ui';
import { baseText, gridMessage } from '../localization/messages';
import TableViewActions from './TableViewActions.vue';
import CsvTransfer from '../csv/CsvTransfer.vue';
import BaseTable from './BaseTable.vue';
import { useTableView } from './useTableView';
const csv = shallowRef<InstanceType<typeof CsvTransfer> | null>(null);
const table = shallowRef<InstanceType<typeof BaseTable> | null>(null);
const { t } = useLocalization();
const {
  openModelSettings,
  reloadLayout,
  tabs,
  selected,
  projection,
  openedRowId,
  windowRevision,
  reviewRevision,
  setEditing,
  tableRows,
  editorRegistry,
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

type DocumentMoreAction = 'ingest' | 'import' | 'export';

const moreMenuAnchor = ref<HTMLElement | null>(null);
const retainedMoreMenuAnchor = shallowRef<HTMLElement | null>(null);
watch(
  moreMenuAnchor,
  next => {
    if (next) retainedMoreMenuAnchor.value = next;
  },
  { flush: 'sync', immediate: true }
);
const moreMenuRef = ref<HTMLElement | null>(null);
const moreMenuOpen = computed(() => moreMenuAnchor.value !== null);
const { style: moreMenuAnchoredStyle } = useAnchoredPosition({
  anchor: moreMenuAnchor,
  floating: moreMenuRef,
  open: moreMenuOpen,
  placement: computed(() => ({ align: 'end' as const, side: 'bottom' as const, gap: 8 })),
});
const moreMenuStyle = computed<CSSProperties>(() => ({
  ...moreMenuAnchoredStyle.value,
  zIndex: rendererUiOverlayLayer('portalMenu'),
}));
const moreMenuOptions = computed<readonly CustomSelectOption<DocumentMoreAction>[]>(() => [
  { value: 'ingest', text: t(baseText('base.ingest.menuEntry')) },
  { value: 'import', text: t(gridMessage('base.csv.import')) },
  { value: 'export', text: t(gridMessage('base.csv.export')) },
]);

function toggleMoreMenu(event: MouseEvent): void {
  const trigger = event.currentTarget instanceof HTMLElement ? event.currentTarget : null;
  if (!trigger) return;
  moreMenuAnchor.value = moreMenuAnchor.value ? null : trigger;
}

function closeMoreMenu(): void {
  moreMenuAnchor.value = null;
}

function handleMoreMenuSelect(action: DocumentMoreAction | null): void {
  moreMenuAnchor.value = null;
  if (action === 'ingest') table.value?.openIngestPanel();
  else if (action === 'import') csv.value?.openImport();
  else if (action === 'export') csv.value?.openExport();
}
</script>
<template>
  <section
    v-if="projection"
    class="base-document"
    @mousedown.left.self="table?.dismissCellSelection()"
    @keydown="table?.handleShortcut($event)"
  >
    <header class="base-document__tabs" @mousedown.left.self="table?.dismissCellSelection()">
      <TableViewActions
        @mousedown.left.self="table?.dismissCellSelection()"
        :key="projection.table.containerId"
        :target="projection.actionTarget"
        :views="tabs"
        :active-view-id="projection.id"
        @select="selected = $event"
      />
      <IconButton
        :active="moreMenuOpen"
        :label="t(baseText('base.document.more'))"
        aria-haspopup="menu"
        :aria-expanded="moreMenuOpen"
        data-base-document-more="true"
        @click="toggleMoreMenu"
      >
        <MoreIcon />
      </IconButton>
      <Teleport to="body">
        <DropdownTransition leave-only>
          <div
            v-if="moreMenuOpen"
            ref="moreMenuRef"
            :style="moreMenuStyle"
            data-base-document-more-panel="true"
          >
            <CustomSelect
              :model-value="null"
              :options="moreMenuOptions"
              :manual-mode="true"
              :parent-is-open="moreMenuOpen"
              semantic-role="menu"
              variant="minimal"
              :bordered="false"
              :external-trigger-ref="retainedMoreMenuAnchor"
              :enable-keyboard-nav="true"
              :trigger-aria-label="t(baseText('base.document.more'))"
              options-max-height="240px"
              @update:model-value="handleMoreMenuSelect"
              @close="closeMoreMenu"
            />
          </div>
        </DropdownTransition>
      </Teleport>
    </header>
    <!-- CSV 进度和弹窗属于同一会话；与菜单分离保持挂载，菜单收起后不中断进行中的导入/导出。 -->
    <CsvTransfer
      ref="csv"
      :key="projection.table.containerId"
      :container-id="projection.table.containerId"
      :view-id="projection.id"
    />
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
      :table-columns="projection.tableColumns"
      :table-rows="tableRows"
      :editor-registry="editorRegistry"
      :row-height="projection.rowHeight"
      :empty-text="t(baseText('base.document.empty'))"
      :on-reload-layout="reloadLayout"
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
  </section>
</template>

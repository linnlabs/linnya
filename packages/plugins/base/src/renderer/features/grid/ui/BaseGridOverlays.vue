<script setup lang="ts">
import type { JsonValue } from '@app/schemas';
import { AlertDialog } from '@linnya/renderer-ui';
import { computed } from 'vue';
import { formatGridMessage, type GridMessageKey, type GridTranslateFn } from '../definitions/gridMessages';
import type { BaseGridColumn, BaseGridTableSource } from '../definitions/gridTypes';
import type { GridEditCommitReason } from '../functions/cellEditors';
import type { GenerationKind } from '../functions/gridGeneration';
import type { CreateLinkedRowRequestPayload } from '../functions/gridLinkedRow';
import type { useGridColumnMenu } from '../orchestration/useGridColumnMenu';
import type { useGridEditController } from '../orchestration/useGridEditController';
import type { useGridGeneration } from '../orchestration/useGridGeneration';
import type { useGridPasteAndFill } from '../orchestration/useGridPasteAndFill';
import type { useGridTasks } from '../orchestration/useGridTasks';
import BaseGridBatchEditDialog from './BaseGridBatchEditDialog.vue';
import BaseGridColumnDialogs from './BaseGridColumnDialogs.vue';
import type { GridColumnGenerationAction } from '../definitions/columnMenuTypes';
import BaseGridColumnMenu from './BaseGridColumnMenu.vue';
import BaseGridFloatingEditor from './BaseGridFloatingEditor.vue';
import BaseGridGenerationDialog from './BaseGridGenerationDialog.vue';
import BaseGridRowMenu, {
  type GridOpenRowMenu,
  type GridRowMenuActionId,
} from './BaseGridRowMenu.vue';
import BaseTaskActionDialogs from './BaseTaskActionDialogs.vue';

type GridEditController = ReturnType<typeof useGridEditController>;
type GridColumnMenuController = ReturnType<typeof useGridColumnMenu>;
type GridGenerationController = ReturnType<typeof useGridGeneration>;
type GridPasteAndFillController = ReturnType<typeof useGridPasteAndFill>;
type GridTasksController = ReturnType<typeof useGridTasks>;

const props = defineProps<{
  table: BaseGridTableSource;
  viewportEl: HTMLDivElement | null;
  physicalScrollTop: number;
  scrollLeft: number;
  visibleFirstRow: number;
  visibleLastRow: number;
  allColumns: readonly BaseGridColumn[];
  hiddenColumns: readonly BaseGridColumn[];
  totalRowCount: number;
  selectedRowIds: readonly string[];
  editController: GridEditController;
  columnMenu: GridColumnMenuController;
  generation: GridGenerationController;
  pasteAndFill?: GridPasteAndFillController;
  tasks: GridTasksController;
  openRowMenu?: GridOpenRowMenu | null;
  canDuplicateRows?: boolean;
  canInsertRows?: boolean;
  canDeleteRows?: boolean;
  /** 行首手柄不能拖动时的原因；放进行菜单的禁用项说明，代替原来的悬停提示。 */
  rowReorderBlockedReason?: string | null;
  batchEditOpen?: boolean;
  batchEditColumns?: readonly BaseGridColumn[];
  batchEditSelectedCount?: number;
  batchEditSubmitting?: boolean;
  batchEditError?: string | null;
  translate: GridTranslateFn;
  onCommitEdit: (reason: GridEditCommitReason) => void;
  onCommitDirectValue: (value: JsonValue, reason: GridEditCommitReason) => void;
  onCancelEdit: () => void;
  creatingInlineOption?: boolean;
  onCreateInlineOption?: (name: string) => void;
  creatingLinkedRow?: boolean;
  onCreateLinkedRow?: (payload: CreateLinkedRowRequestPayload) => void;
  onConflictUseMine: () => void;
  onConflictUseLatest: () => void;
  onLocateEditedCell: () => void;
  onOpenUniqueConflict: () => void;
}>();

const emit = defineEmits<{
  openModelSettings: [kind: GenerationKind];
  closeRowMenu: [];
  selectRowMenuAction: [action: GridRowMenuActionId];
  closeBatchEdit: [];
  submitBatchEdit: [payload: { readonly columnId: string; readonly value: JsonValue }];
}>();

function tGrid(key: GridMessageKey, params?: Readonly<Record<string, string | number>>): string {
  return formatGridMessage(props.translate, key, params);
}

const pendingPasteAppend = computed(() => props.pasteAndFill?.pendingPasteAppend.value ?? null);

const openColumnGenHeaderState = computed(() => {
  const menu = props.columnMenu.openMenu.value;
  if (!menu || menu.kind !== 'column') return null;
  return props.generation.getColumnHeaderState(menu.column);
});

const dialogStaleCount = computed(() => {
  const dlg = props.generation.activeDialog.value;
  if (!dlg || dlg.mode === 'create') return 0;
  return props.generation.getColumnStaleCount(dlg.column.id);
});

const dialogActiveBatch = computed(() => {
  const dlg = props.generation.activeDialog.value;
  if (!dlg || dlg.mode === 'create') return null;
  return props.generation.getColumnBatch(dlg.column.id);
});

function handleColumnGenerationAction(action: GridColumnGenerationAction): void {
  const menu = props.columnMenu.openMenu.value;
  if (!menu || menu.kind !== 'column') return;
  const col = menu.column;
  props.columnMenu.closeMenu();
  if (action === 'createText') props.generation.openCreateDialog(col, 'text');
  else if (action === 'createImage') props.generation.openCreateDialog(col, 'image');
  else if (action === 'run') props.generation.openRunDialog(col);
  else if (action === 'configure') props.generation.openConfigureDialog(col);
  else if (action === 'stop') void props.generation.stopBatch(col.id);
  else if (action === 'retry') void props.generation.retryFailed(col.id);
}
</script>

<template>
  <BaseGridFloatingEditor
    v-if="editController.session.value?.interactionMode === 'popover'"
    :session="editController.session.value"
    :table="table"
    :viewport-el="viewportEl"
    :physical-scroll-top="physicalScrollTop"
    :scroll-left="scrollLeft"
    :visible-first-row="visibleFirstRow"
    :visible-last-row="visibleLastRow"
    :can-create-option="columnMenu.hasColumnOperations.value"
    :creating-option="Boolean(creatingInlineOption)"
    :creating-linked-row="Boolean(creatingLinkedRow)"
    :translate="translate"
    @update:draft="editController.setDraft"
    @update:draft-value="editController.setDraftValue"
    @update:filter-query="editController.setFilterQuery"
    @commit="onCommitEdit"
    @commit-value="onCommitDirectValue"
    @create-option="name => onCreateInlineOption?.(name)"
    @create-linked-row="payload => onCreateLinkedRow?.(payload)"
    @cancel="onCancelEdit"
    @resolve-conflict-use-mine="onConflictUseMine"
    @resolve-conflict-use-latest="onConflictUseLatest"
    @locate-cell="onLocateEditedCell"
    @open-conflict-record="onOpenUniqueConflict"
  />

  <BaseGridColumnMenu
    :open-menu="columnMenu.openMenu.value"
    :query-actions="columnMenu.openMenuQueryActions.value"
    :column-actions="columnMenu.openMenuActions.value"
    :can-create-ai-column="generation.canCreateAiColumn.value"
    :has-generation-port="generation.hasGenerationPort.value"
    :generation-header-state="openColumnGenHeaderState"
    :relation-target="columnMenu.openMenuRelationTarget.value"
    :translate="translate"
    @close="columnMenu.closeMenu"
    @open-relation-table="columnMenu.openRelationTable"
    @select-query-action="columnMenu.triggerQueryAction"
    @select-choice-filter="columnMenu.triggerChoiceFilter"
    @select-column-action="columnMenu.triggerColumnAction"
    @select-generation-action="handleColumnGenerationAction"
    @select-setting="columnMenu.triggerSettingCommand"
    @manage-column-source="columnMenu.triggerManageColumnSource"
    @toggle-source-lock="() => void columnMenu.triggerToggleSourceLock()"
  />

  <BaseGridRowMenu
    :open-menu="openRowMenu ?? null"
    :can-duplicate="Boolean(canDuplicateRows)"
    :can-insert-rows="Boolean(canInsertRows)"
    :can-delete-rows="Boolean(canDeleteRows)"
    :reorder-blocked-reason="rowReorderBlockedReason ?? null"
    :translate="translate"
    @close="emit('closeRowMenu')"
    @select-action="emit('selectRowMenuAction', $event)"
  />

  <BaseGridBatchEditDialog
    v-if="batchEditOpen"
    :table="table"
    :columns="batchEditColumns ?? allColumns"
    :selected-count="batchEditSelectedCount ?? 0"
    :submitting="Boolean(batchEditSubmitting)"
    :error-message="batchEditError ?? null"
    :translate="translate"
    @close="emit('closeBatchEdit')"
    @submit="emit('submitBatchEdit', $event)"
  />

  <BaseGridColumnDialogs
    v-if="columnMenu.activeDialog.value"
    :dialog="columnMenu.activeDialog.value"
    :all-columns="allColumns"
    :translate="translate"
    @close="columnMenu.closeDialog"
    @update:edit-draft="columnMenu.updateEditDraft"
    @submit-edit="columnMenu.submitEdit"
    @add-option="columnMenu.addOptionDraft"
    @remove-option="columnMenu.removeOptionDraft"
    @update-option="columnMenu.updateOptionDraft"
    @move-option="columnMenu.moveOptionDraft"
    @select-target-type="columnMenu.selectChangeTypeTarget"
    @select-relation-target="columnMenu.selectRelationTarget"
    @refresh-type-preview="columnMenu.refreshTypePreview"
    @locate-duplicate="columnMenu.locateDuplicateRow"
  />

  <BaseGridGenerationDialog
    v-if="generation.activeDialog.value"
    :dialog="generation.activeDialog.value"
    :table="table"
    :all-columns="allColumns"
    :total-row-count="totalRowCount"
    :selected-row-ids="selectedRowIds"
    :stale-count="dialogStaleCount"
    :active-batch="dialogActiveBatch"
    :translate="translate"
    @close="generation.closeDialog"
    @submit-create-and-sample="generation.submitCreateAndSample"
    @submit-rollout="generation.submitRollout"
    @save-settings="generation.saveColumnSettings"
    @open-model-settings="emit('openModelSettings', $event)"
  />

  <BaseTaskActionDialogs
    :pending-reclaim="tasks.pendingReclaim.value"
    :pending-return="tasks.pendingReturn.value"
    :busy="Boolean(tasks.busyRowId.value)"
    :translate="translate"
    @confirm-reclaim="choice => void tasks.confirmReclaim(choice)"
    @update:return-draft="tasks.updateReturnDraft"
    @submit-return="() => void tasks.submitPendingReturn()"
    @cancel="tasks.cancelPendingDialog"
  />

  <AlertDialog
    v-if="columnMenu.pendingUnlockColumn.value"
    :visible="true"
    :is-confirmation="true"
    :title="
      tGrid('base.grid.column.source.unlockTitle', {
        column: columnMenu.pendingUnlockColumn.value.label,
      })
    "
    :message="tGrid('base.grid.column.source.unlockMessage')"
    :confirm-text="tGrid('base.grid.column.source.unlockConfirm')"
    :cancel-text="tGrid('base.grid.column.source.unlockCancel')"
    data-source-unlock-dialog="true"
    @confirm="() => void columnMenu.confirmUnlockColumn()"
    @cancel="columnMenu.cancelUnlockColumn"
    @close="columnMenu.cancelUnlockColumn"
  />

  <AlertDialog
    v-if="pendingPasteAppend"
    :visible="true"
    :is-confirmation="true"
    :title="tGrid('base.grid.batch.appendConfirmTitle')"
    :message="
      tGrid('base.grid.batch.appendConfirmMessage', { count: pendingPasteAppend.missingRowCount })
    "
    :risk-message="
      pendingPasteAppend.hasSortOrFilter ? tGrid('base.grid.batch.appendSortFilterNotice') : ''
    "
    :confirm-text="
      tGrid('base.grid.batch.appendConfirmAction', { count: pendingPasteAppend.missingRowCount })
    "
    :cancel-text="tGrid('base.grid.action.cancel')"
    @confirm="() => void pasteAndFill?.confirmPasteAppend()"
    @cancel="() => pasteAndFill?.cancelPasteAppend()"
    @close="() => pasteAndFill?.cancelPasteAppend()"
  />
</template>

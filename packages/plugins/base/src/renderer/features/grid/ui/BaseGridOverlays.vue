<script setup lang="ts">
import type { JsonValue } from '@app/schemas';
import type { GridTranslateFn } from '../definitions/gridMessages';
import type { BaseGridColumn, BaseGridTableSource } from '../definitions/gridTypes';
import type { GridEditCommitReason } from '../functions/cellEditors';
import type { useGridColumnMenu } from '../orchestration/useGridColumnMenu';
import type { useGridEditController } from '../orchestration/useGridEditController';
import BaseGridColumnDialogs from './BaseGridColumnDialogs.vue';
import BaseGridColumnMenu from './BaseGridColumnMenu.vue';
import BaseGridFloatingEditor from './BaseGridFloatingEditor.vue';

type GridEditController = ReturnType<typeof useGridEditController>;
type GridColumnMenuController = ReturnType<typeof useGridColumnMenu>;

defineProps<{
  table: BaseGridTableSource;
  viewportEl: HTMLDivElement | null;
  physicalScrollTop: number;
  scrollLeft: number;
  visibleFirstRow: number;
  visibleLastRow: number;
  hiddenColumns: readonly BaseGridColumn[];
  editController: GridEditController;
  columnMenu: GridColumnMenuController;
  translate: GridTranslateFn;
  onCommitEdit: (reason: GridEditCommitReason) => void;
  onCommitDirectValue: (value: JsonValue, reason: GridEditCommitReason) => void;
  onCancelEdit: () => void;
  onConflictUseMine: () => void;
  onConflictUseLatest: () => void;
  onLocateEditedCell: () => void;
}>();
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
    :translate="translate"
    @update:draft="editController.setDraft"
    @update:draft-value="editController.setDraftValue"
    @update:filter-query="editController.setFilterQuery"
    @commit="onCommitEdit"
    @commit-value="onCommitDirectValue"
    @cancel="onCancelEdit"
    @resolve-conflict-use-mine="onConflictUseMine"
    @resolve-conflict-use-latest="onConflictUseLatest"
    @locate-cell="onLocateEditedCell"
  />

  <BaseGridColumnMenu
    v-if="columnMenu.openMenu.value"
    :open-menu="columnMenu.openMenu.value"
    :column-actions="columnMenu.openMenuActions.value"
    :hidden-columns="hiddenColumns"
    :translate="translate"
    @close="columnMenu.closeMenu"
    @select-column-action="columnMenu.triggerColumnAction"
    @restore-hidden-column="columnMenu.restoreHidden"
  />

  <BaseGridColumnDialogs
    v-if="columnMenu.activeDialog.value"
    :dialog="columnMenu.activeDialog.value"
    :translate="translate"
    @close="columnMenu.closeDialog"
    @update:rename-draft="columnMenu.setRenameDraft"
    @submit-rename="columnMenu.submitRename"
    @submit-remove="columnMenu.submitRemove"
    @add-option="columnMenu.addOptionDraft"
    @remove-option="columnMenu.removeOptionDraft"
    @update-option="columnMenu.updateOptionDraft"
    @move-option="columnMenu.moveOptionDraft"
    @submit-options="columnMenu.submitOptions"
    @select-target-type="columnMenu.selectChangeTypeTarget"
    @refresh-type-preview="columnMenu.refreshTypePreview"
    @confirm-type-change="columnMenu.confirmTypeChange"
  />
</template>

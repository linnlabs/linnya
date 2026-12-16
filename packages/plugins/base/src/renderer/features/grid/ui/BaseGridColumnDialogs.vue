<script setup lang="ts">
import {
  defaultGridMessageTranslate,
  type GridTranslateFn,
} from '../definitions/gridMessages';
import type { BaseGridColumn } from '../definitions/gridTypes';
import type { GridDraftOptionCategory, GridOptionColor } from '../functions/gridColumnMenu';
import type { GridColumnKind } from '../functions/taskColumns';
import type { GridActiveColumnDialog } from '../orchestration/useGridColumnEditDialog';
import BaseGridEditColumnDialog, {
  type EditColumnDraftPatch,
} from './BaseGridEditColumnDialog.vue';

withDefaults(
  defineProps<{
    dialog: GridActiveColumnDialog | null;
    /** 本表全部列（含隐藏列），改类型时据此标出已有的任务列。 */
    allColumns: readonly BaseGridColumn[];
    translate?: GridTranslateFn;
  }>(),
  {
    translate: defaultGridMessageTranslate,
  }
);

const emit = defineEmits<{
  close: [];
  'update:editDraft': [patch: EditColumnDraftPatch];
  submitEdit: [allowSimilar: boolean];
  addOption: [];
  removeOption: [key: string];
  updateOption: [
    key: string,
    patch: Partial<{
      readonly name: string;
      readonly category: GridDraftOptionCategory | '';
      readonly color: GridOptionColor | '';
    }>,
  ];
  moveOption: [index: number, delta: -1 | 1];
  selectTargetType: [kind: GridColumnKind];
  selectRelationTarget: [value: string];
  refreshTypePreview: [];
  locateDuplicate: [rowId: string];
}>();
</script>

<template>
  <!-- 统一编辑列对话框（列名、类型预览、格式、选项与显示方式） -->
  <BaseGridEditColumnDialog
    v-if="dialog?.kind === 'edit'"
    :dialog="dialog"
    :all-columns="allColumns"
    :translate="translate"
    @close="emit('close')"
    @update:draft="emit('update:editDraft', $event)"
    @select-target-type="emit('selectTargetType', $event)"
    @select-relation-target="emit('selectRelationTarget', $event)"
    @refresh-type-preview="emit('refreshTypePreview')"
    @add-option="emit('addOption')"
    @remove-option="emit('removeOption', $event)"
    @update-option="(key, patch) => emit('updateOption', key, patch)"
    @move-option="(index, delta) => emit('moveOption', index, delta)"
    @submit="emit('submitEdit', $event)"
    @locate-duplicate="emit('locateDuplicate', $event)"
  />
</template>

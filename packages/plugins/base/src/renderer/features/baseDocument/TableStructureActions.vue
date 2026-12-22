<script setup lang="ts">
import { computed } from 'vue';
import {
  BaseGridNewColumnPopover,
  taskColumnHolders,
  type BaseGridColumn,
  type BaseGridTableSource,
} from '../grid';
import { useTableStructure } from './useTableStructure';
const props = defineProps<{
  table: BaseGridTableSource;
  /** 本表全部列（含隐藏列），类型菜单据此标出已有的任务列。 */
  columns: readonly BaseGridColumn[];
  translate: (key: string) => string;
}>();
const taskHolders = computed(() => taskColumnHolders(props.columns));
const emit = defineEmits<{ columnCreated: [columnId: string]; openRowDetail: [rowId: string] }>();
const {
  open,
  busy,
  error,
  type,
  taskType,
  hasRecords,
  tables,
  anchorEl,
  placement,
  insertIndicator,
  addColumnActive,
  start,
  close,
  addColumn,
  addRow,
  similarName,
} = useTableStructure(
  () => props.table,
  props.translate,
  () => props.columns,
  columnId => emit('columnCreated', columnId),
  rowId => emit('openRowDetail', rowId)
);
defineExpose({ start, addRow, insertIndicator, addColumnActive });
</script>
<template>
  <BaseGridNewColumnPopover
    :visible="open"
    :anchor-el="anchorEl"
    :placement="placement"
    :busy="busy"
    :error="error"
    :similar-name="similarName"
    :default-target-table-id="table.containerId"
    :relation-tables="tables"
    :task-holders="taskHolders"
    :has-records="hasRecords"
    :translate="translate"
    @close="close"
    @update:type="type = $event"
    @update:task-type="taskType = $event"
    @submit="addColumn"
  />
</template>

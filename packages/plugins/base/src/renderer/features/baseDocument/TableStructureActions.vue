<script setup lang="ts">
import {
  BaseGridCreateColumnDialog,
  BaseGridNewColumnPopover,
  type BaseGridTableSource,
} from '../grid';
import { useTableStructure } from './useTableStructure';
const props = defineProps<{ table: BaseGridTableSource; translate: (key: string) => string }>();
const emit = defineEmits<{ columnCreated: [columnId: string] }>();
const {
  open,
  busy,
  error,
  type,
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
  key => props.translate(key),
  columnId => emit('columnCreated', columnId)
);
defineExpose({ start, addRow, insertIndicator, addColumnActive });
</script>
<template>
  <p v-if="error && !open" role="alert">{{ error }}</p>
  <BaseGridNewColumnPopover
    v-if="anchorEl"
    :visible="open"
    :anchor-el="anchorEl"
    :placement="placement"
    :busy="busy"
    :error="error"
    :similar-name="similarName"
    :default-target-table-id="table.containerId"
    :relation-tables="tables"
    :translate="translate"
    @close="close"
    @update:type="type = $event"
    @submit="addColumn"
  />
  <BaseGridCreateColumnDialog
    v-else
    :visible="open"
    :busy="busy"
    :error="error"
    :similar-name="similarName"
    :default-target-table-id="table.containerId"
    :relation-tables="tables"
    :translate="translate"
    @close="close"
    @update:type="type = $event"
    @submit="addColumn"
  />
</template>

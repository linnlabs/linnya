<script setup lang="ts">
import { BaseGridCreateColumnDialog, type BaseGridTableSource } from '../grid';
import { useTableStructure } from './useTableStructure';
const props = defineProps<{ table: BaseGridTableSource; translate: (key: string) => string }>();
const { open, busy, error, type, tables, start, addColumn, addRow, similarName } =
  useTableStructure(
    () => props.table,
    key => props.translate(key)
  );
defineExpose({ start, addRow });
</script>
<template>
  <p v-if="error && !open" role="alert">{{ error }}</p>
  <BaseGridCreateColumnDialog
    :visible="open"
    :busy="busy"
    :error="error"
    :similar-name="similarName"
    :default-target-table-id="table.containerId"
    :relation-tables="tables"
    :translate="translate"
    @close="open = false"
    @update:type="type = $event"
    @submit="addColumn"
  />
</template>

<script setup lang="ts">
import { useLocalization } from '@app/localization';
import {
  BaseGrid,
  type BaseGridTableSource,
  type BaseGridColumn,
  type GridCellEditorRegistry,
  type BaseGridRowHeight,
} from '../grid';
import { gridMessage } from '../localization/messages';

defineProps<{
  emptyText: string;
  editorRegistry?: GridCellEditorRegistry;
  table?: BaseGridTableSource;
  columns?: readonly BaseGridColumn[];
  rowHeight?: BaseGridRowHeight;
}>();
const { t } = useLocalization();
const translate = (message: string) => t(gridMessage(message));
</script>
<template>
  <BaseGrid
    v-if="table?.columnIds.length"
    :table="table"
    :editor-registry="editorRegistry"
    :columns="columns"
    :row-height="rowHeight"
    :empty-text="emptyText"
    :translate="translate"
  />
  <section v-else class="base-table">
    <p>{{ emptyText }}</p>
  </section>
</template>

<script setup lang="ts">
import { useLocalization } from '@app/localization';
import { SegmentedTabs } from '@linnya/renderer-ui';
import { baseText } from '../localization/messages';
import TableViewActions from './TableViewActions.vue';
import CsvTransfer from '../csv/CsvTransfer.vue';
import BaseTable from './BaseTable.vue';
import { openedTable } from './openedTable';
import { useTableView } from './useTableView';
const { t } = useLocalization();
const {
  openModelSettings,
  tabs,
  selected,
  projection,
  windowRevision,
  setEditing,
  error,
  detailSource,
  editorRegistry,
  actionError,
  undoRemove,
  pendingUndo,
  toolbarFilter,
} = useTableView();
</script>
<template>
  <section v-if="projection" class="base-document">
    <TableViewActions :target="projection.actionTarget" @select="selected = $event" />
    <CsvTransfer
      :key="projection.table.containerId"
      :container-id="projection.table.containerId"
      :view-id="projection.id"
    />
    <SegmentedTabs
      v-if="tabs.length > 1 && projection.id"
      :model-value="projection.id"
      :tabs="tabs"
      :aria-label="t(baseText('base.document.views'))"
      @update:model-value="selected = $event"
    />
    <p v-if="error" role="alert">{{ error }}</p>
    <p v-if="actionError" role="alert">{{ actionError }}</p>
    <BaseTable
      v-if="!error"
      :key="projection.table.containerId"
      :initial-row-id="openedTable?.rowId"
      :view="projection.view"
      :auto-cover="projection.autoCover"
      :toolbar-filter="toolbarFilter"
      :undo-remove="Boolean(pendingUndo)"
      @open-model-settings="openModelSettings"
      @settings="projection.saveSettings"
      @undo="undoRemove"
      :table="projection.table"
      :window-revision="windowRevision"
      @editing="setEditing"
      :columns="projection.columns"
      :detail-source="detailSource"
      :editor-registry="editorRegistry"
      :row-height="projection.rowHeight"
      :empty-text="t(baseText('base.document.empty'))"
    />
  </section>
</template>

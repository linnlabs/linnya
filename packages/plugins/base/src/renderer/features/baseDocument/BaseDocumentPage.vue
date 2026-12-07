<script setup lang="ts">
import { useTemplateRef } from 'vue';
import { useLocalization } from '@app/localization';
import { MoreIcon } from '@linnya/renderer-ui/icons';
import { BaseDropdown, IconButton, DROPDOWN_SURFACE_CLASSES } from '@linnya/renderer-ui';
import { baseText } from '../localization/messages';
import TableViewActions from './TableViewActions.vue';
import CsvTransfer from '../csv/CsvTransfer.vue';
import BaseTable from './BaseTable.vue';
import { openedTable } from './openedTable';
import { useTableView } from './useTableView';
const csv = useTemplateRef<InstanceType<typeof CsvTransfer>>('csv');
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
    <header class="base-document__tabs">
      <TableViewActions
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
      @import-csv="csv?.openImport()"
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

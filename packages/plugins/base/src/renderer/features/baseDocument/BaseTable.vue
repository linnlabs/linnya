<script setup lang="ts">
import { useLocalization } from '@app/localization';
import {
  BaseGrid,
  type BaseGridTableSource,
  type BaseGridColumn,
  type GridCellEditorRegistry,
  type BaseGridRowHeight,
} from '../grid';
import type { BaseView } from '../../../shared/definitions/view';
import { isRecord } from '@linnya/foundation';
import { baseText, gridMessage } from '../localization/messages';

defineProps<{
  emptyText: string;
  editorRegistry?: GridCellEditorRegistry;
  table?: BaseGridTableSource & {
    readonly invalidReferences?: BaseView['invalidReferences'];
    readonly hiddenColumns?: readonly BaseGridColumn[];
  };
  columns?: readonly BaseGridColumn[];
  rowHeight?: BaseGridRowHeight;
}>();
// 接受失效提示的网格自行显示；旧网格和无列页面由文档显示一次。
const gridProps = 'props' in BaseGrid && isRecord(BaseGrid.props) ? BaseGrid.props : {};
const gridShowsNotices = 'invalidReferences' in gridProps;
const gridHasHiddenMenu = 'hiddenColumns' in gridProps;
const { t } = useLocalization();
const translate = (message: string) => t(gridMessage(message));
</script>
<template>
  <template v-if="!table?.columnIds.length || !gridShowsNotices">
    <p v-for="ref in table?.invalidReferences" :key="ref.usage + ref.columnId" role="status">
      {{ t({ ...baseText(`base.view.invalid.${ref.usage}`), params: { field: ref.label } }) }}
    </p>
  </template>
  <BaseGrid
    v-if="table?.columnIds.length"
    :table="table"
    v-bind="gridHasHiddenMenu ? { hiddenColumns: table.hiddenColumns } : {}"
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

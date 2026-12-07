<script setup lang="ts">
import { computed, shallowRef, onBeforeUnmount, useTemplateRef, watch } from 'vue';
import { BaseRecordDetailPanel } from '../recordDetail';
import { useViewFind } from './useViewFind';
import { preserveWindowScroll } from './windowScroll';
import { useLocalization } from '@app/localization';
import { BaseButton } from '@linnya/renderer-ui';
import {
  BaseGrid,
  BaseGridViewToolbar,
  type BaseGridTableSource,
  type BaseGridColumn,
  type GridCellEditorRegistry,
  type BaseGridRowHeight,
} from '../grid';
import { baseText, gridMessage } from '../localization/messages';
import type { BaseView } from '../../../shared/definitions/view';
import type { ViewSettings } from '../../../shared/features/baseDocument/layout';
import TableStructureActions from './TableStructureActions.vue';
const props = defineProps<{
  windowRevision?: number;
  emptyText: string;
  editorRegistry?: GridCellEditorRegistry;
  table?: BaseGridTableSource;
  detailSource?: BaseGridTableSource['source'];
  view?: BaseView;
  columns?: readonly BaseGridColumn[];
  rowHeight?: BaseGridRowHeight;
  undoRemove?: boolean;
  toolbarFilter?: BaseView['filter'];
}>();
const emit = defineEmits<{
  editing: [active: boolean];
  settings: [patch: ViewSettings];
  undo: [];
}>();
const grid = useTemplateRef<InstanceType<typeof BaseGrid>>('grid');
const detailRow = shallowRef<string | null>(null);
const restoreGridFocus = () => grid.value?.focusActiveCell();
preserveWindowScroll(grid, () => props.windowRevision);
watch(
  () => Boolean(grid.value?.getEditSession()),
  value => emit('editing', value),
  { flush: 'sync' }
);
onBeforeUnmount(() => emit('editing', false));
const { t } = useLocalization();
const translate = (key: string) => t(gridMessage(key));
// 全窗失效时更新查询，让网格刷新缓存并保留用户刚获得的恢复回执。
const windowSorts = shallowRef<BaseGridTableSource['sorts']>();
watch(
  [() => props.table?.sorts, () => props.windowRevision],
  ([sorts]) => {
    windowSorts.value = [...(sorts ?? [])];
  },
  { immediate: true, flush: 'sync' }
);
const tableWindow = computed(() => props.table && { ...props.table, sorts: windowSorts.value });
const allColumns = computed(() => [
  ...(props.columns ?? []),
  ...(props.table?.hiddenColumns ?? []),
]);
const { find, closeFind } = useViewFind(
  grid,
  () => props.view,
  findText => emit('settings', { findText })
);
</script>
<template>
  <TableStructureActions
    v-if="table?.source.columnOperations"
    :table="table"
    :translate="translate"
  />
  <BaseButton
    v-if="undoRemove && !grid?.getPendingColumnUndo()"
    size="sm"
    variant="secondary"
    @click="emit('undo')"
    >{{ translate('base.document.undoRemove') }}</BaseButton
  >
  <template v-if="!table?.columnIds.length">
    <p v-for="ref in table?.invalidReferences" :key="ref.usage + ref.columnId" role="status">
      {{ t({ ...baseText(`base.view.invalid.${ref.usage}`), params: { field: ref.label } }) }}
    </p>
  </template>
  <template v-if="tableWindow?.columnIds.length">
    <BaseGridViewToolbar
      :columns="allColumns"
      :filter="toolbarFilter ?? view?.filter"
      :sorts="view?.order.sorts"
      :group="view?.group"
      :find-state="grid?.getFindState()"
      :translate="translate"
      @update:filter="emit('settings', { filter: $event })"
      @update:order="emit('settings', { order: $event })"
      @update:group="emit('settings', { group: $event })"
      @find:open="grid?.openFind()"
      @find:close="closeFind"
      @find:query="find"
      @find:next="grid?.nextFindMatch()"
      @find:prev="grid?.prevFindMatch()"
    />
    <div class="base-document__grid-detail">
      <BaseGrid
        ref="grid"
        @open-row-detail="detailRow = $event"
        :table="tableWindow"
        :hidden-columns="tableWindow.hiddenColumns"
        :editor-registry="editorRegistry"
        :columns="columns"
        :row-height="rowHeight"
        :empty-text="emptyText"
        :translate="translate"
      />
      <BaseRecordDetailPanel
        v-if="detailRow"
        :table="{ ...tableWindow, source: detailSource ?? tableWindow.source }"
        :row-id="detailRow"
        :columns="columns ?? []"
        :hidden-columns="tableWindow.hiddenColumns"
        :editor-registry="editorRegistry"
        :translate="translate"
        :restore-focus="restoreGridFocus"
        @select-row="detailRow = $event"
        @close="detailRow = null"
      />
    </div>
  </template>
  <section v-else class="base-table">
    <p>{{ emptyText }}</p>
  </section>
</template>

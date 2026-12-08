<script setup lang="ts">
import { computed, shallowRef, onBeforeUnmount, watch } from 'vue';
import { BaseBoardView, resolveBoardGroupColumn } from '../board';
import { BaseGalleryView } from '../gallery';
import { useRecoveredGeneration } from './recoveredGeneration';
import { restoreVisibleSlots } from './visibleColumnSlots';
import { groupedDetail } from './groupedDetail';
import { cardFieldLayout } from './cardFieldLayout';
import { BaseRecordDetailPanel } from '../recordDetail';
import { withSavedRelativeDates } from './useViewSettings';
import { useViewFind } from './useViewFind';
import { preserveWindowScroll } from './windowScroll';
import { useLocalization } from '@app/localization';
import { useSharedComponentLocalization } from '@linnya/renderer-ui/localization';
import { AddIcon } from '@linnya/renderer-ui/icons';
import { IconButton, BaseButton } from '@linnya/renderer-ui';
import {
  BaseGrid,
  BaseGridViewToolbar,
  type BaseGridTableSource,
  type BaseGridColumn,
  type GridCellEditorRegistry,
  type BaseGridRowHeight,
  type GridRecordActionId,
} from '../grid';
import { baseText, gridMessage } from '../localization/messages';
import type { BaseView } from '../../../shared/definitions/view';
import type { ViewSettings } from '../../../shared/features/baseDocument/layout';
import TableStructureActions from './TableStructureActions.vue';
const props = defineProps<{
  initialRowId?: string;
  windowRevision?: number;
  emptyText: string;
  editorRegistry?: GridCellEditorRegistry;
  table?: BaseGridTableSource;
  detailSource?: BaseGridTableSource['source'];
  view?: BaseView;
  autoCover?: string;
  columns?: readonly BaseGridColumn[];
  rowHeight?: BaseGridRowHeight;
  undoRemove?: boolean;
  toolbarFilter?: BaseView['filter'];
}>();
const emit = defineEmits<{
  editing: [active: boolean];
  settings: [patch: ViewSettings];
  undo: [];
  openModelSettings: [];
  importCsv: [];
}>();
const toolbar = shallowRef<InstanceType<typeof BaseGridViewToolbar> | null>(null);
const structure = shallowRef<InstanceType<typeof TableStructureActions> | null>(null);
const grid = shallowRef<InstanceType<typeof BaseGrid> | null>(null);
const collapsedKeys = computed(() => props.view?.collapsedGroupKeys ?? []);
const board = shallowRef<InstanceType<typeof BaseBoardView> | null>(null);
const gallery = shallowRef<InstanceType<typeof BaseGalleryView> | null>(null);
const isGrid = computed(() => !props.view || props.view.type === 'grid');
const activeView = computed(() =>
  props.view?.type === 'kanban'
    ? board.value
    : props.view?.type === 'gallery'
      ? gallery.value
      : grid.value
);
const detailRow = shallowRef<string | null>(props.initialRowId ?? null);
watch(
  () => props.initialRowId,
  id => {
    if (id) detailRow.value = id;
  }
);
watch(
  () => props.view?.id,
  () => {
    detailRow.value = null;
  }
);
const restoreGridFocus = () => grid.value?.focusActiveCell();
preserveWindowScroll(grid, () => props.windowRevision);
watch(
  () => Boolean(grid.value?.getEditSession()),
  value => emit('editing', value),
  { flush: 'sync' }
);
onBeforeUnmount(() => emit('editing', false));
const { t } = useLocalization();
const { sharedComponentMessage } = useSharedComponentLocalization();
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
const detailOccurrence = shallowRef(0);
function selectDetail(id: string) {
  // 同一行可在相邻的两个多选组出现；这次导航仍需要让面板重新接纳位置。
  if (id === detailRow.value) detailOccurrence.value++;
  detailRow.value = id;
}
const detailOpen = computed(() => Boolean(detailRow.value));
// 详情“更多”菜单的动作交给网格执行：行菜单、撤销记录与移入回收站后的恢复提示都只有网格这一份。
// 看板与画廊还没有这组动作，详情里也就不显示“更多”。
function runGridRecordAction(
  record: { readonly rowId: string; readonly version: number },
  action: GridRecordActionId
): Promise<string | null> {
  return grid.value?.runRecordAction(record, action) ?? Promise.resolve(null);
}
const detailTable = computed(() => {
  const table = tableWindow.value;
  if (!table || !detailOpen.value) return;
  const source = props.detailSource ?? table.source;
  const group = props.view?.type === 'grid' && props.view.group;
  const handle = grid.value;
  return {
    ...table,
    source:
      group && handle
        ? groupedDetail(source, group, handle.getGroups(), () => handle.getSelectionState().active)
        : source,
  };
});
const allColumns = computed(() => [
  ...(props.columns ?? []),
  ...(props.table?.hiddenColumns ?? []),
]);
const { batches, error: generationError } = useRecoveredGeneration(() => props.table);
// 分组窗口缓存按组键建立，换粒度时旧的日键不能送入新的周查询。
const groupWindowKey = computed(() =>
  JSON.stringify([props.view?.id, props.view?.group?.columnId, props.view?.group?.dateUnit])
);
function saveGroup(group: BaseView['group']) {
  const type = allColumns.value.find(c => c.id === group?.columnId)?.type;
  emit('settings', {
    group:
      group && !group.dateUnit && (type === 'date' || type === 'datetime')
        ? { ...group, dateUnit: 'day' }
        : group,
  });
}
// 泳道的缓存以选项 ID 为键。切换分列字段时必须换一份缓存，旧字段的组键不能用于新查询。
const boardKey = computed(() => {
  const col = resolveBoardGroupColumn(allColumns.value, props.view?.group?.columnId);
  return JSON.stringify([props.view?.id, col?.id, col?.options?.map(opt => opt.id)]);
});
function saveCardFields(ids: readonly string[]) {
  if (props.view)
    emit('settings', { visibleColumns: cardFieldLayout(props.view, ids, allColumns.value[0]?.id) });
}
const pendingRevealColumnId = shallowRef<string | null>(null);
watch(
  [() => props.columns, pendingRevealColumnId],
  ([cols, colId]) => {
    if (!colId || !cols?.some(col => col.id === colId)) return;
    if (grid.value?.revealColumnById(colId)) {
      pendingRevealColumnId.value = null;
    }
  },
  { flush: 'post' }
);
function onColumnCreated(columnId: string) {
  pendingRevealColumnId.value = columnId;
}
function startEmptyAddColumn(event: MouseEvent) {
  const anchorEl = event.currentTarget instanceof HTMLElement ? event.currentTarget : null;
  structure.value?.start(anchorEl ? { anchorEl } : undefined);
}
const { find, closeFind } = useViewFind(
  activeView,
  () => grid.value?.getGroups(),
  () => props.view,
  findText => emit('settings', { findText })
);
</script>
<template>
  <TableStructureActions
    ref="structure"
    v-if="table?.source.columnOperations"
    :table="table"
    :translate="translate"
    @column-created="onColumnCreated"
  />
  <BaseButton
    v-if="undoRemove && !grid?.getPendingColumnUndo()"
    size="sm"
    variant="secondary"
    @click="emit('undo')"
    >{{ translate('base.document.undoRemove') }}</BaseButton
  >
  <p v-if="generationError" role="alert">{{ generationError }}</p>
  <template v-if="!table?.columnIds.length">
    <p v-for="ref in table?.invalidReferences" :key="ref.usage + ref.columnId" role="status">
      {{ t({ ...baseText(`base.view.invalid.${ref.usage}`), params: { field: ref.label } }) }}
    </p>
  </template>
  <!-- 工具条与网格同属表格区：放大查看的详情盖住整个表格区，窄时浮起的详情也以它的宽度判断。 -->
  <div
    v-if="tableWindow && (tableWindow.columnIds.length || (view && view.type !== 'grid'))"
    class="base-document__table-area"
  >
    <BaseGridViewToolbar
      ref="toolbar"
      :show-add-record="Boolean(tableWindow.source.operations?.addRow)"
      @add-record="structure?.addRow()"
      :show-columns-button="isGrid"
      :visible-column-ids="tableWindow.columnIds"
      @update:visible-columns="
        emit('settings', { visibleColumns: restoreVisibleSlots(view, $event) })
      "
      :show-group="isGrid"
      :columns="allColumns"
      :container-id="tableWindow.containerId"
      :search-relation-targets="tableWindow.searchRelationTargets"
      :list-assignee-candidates="tableWindow.listAssigneeCandidates"
      :row-height="isGrid ? rowHeight : undefined"
      @update:row-height="emit('settings', { rowHeight: $event })"
      :filter="toolbarFilter ?? view?.filter"
      :sorts="view?.order.sorts"
      :group="view?.group"
      :find-state="activeView?.getFindState()"
      :undo-state="activeView?.getUndoState()"
      @undo="activeView?.undo()"
      @redo="activeView?.redo()"
      :translate="translate"
      @update:filter="
        emit('settings', { filter: withSavedRelativeDates(toolbarFilter ?? view?.filter, $event) })
      "
      @update:order="emit('settings', { order: $event })"
      @update:group="saveGroup"
      @find:open="activeView?.openFind()"
      @find:close="closeFind"
      @find:query="find"
      @find:next="activeView?.nextFindMatch()"
      @find:prev="activeView?.prevFindMatch()"
    />
    <div class="base-document__grid-detail">
      <BaseBoardView
        ref="board"
        v-if="view?.type === 'kanban'"
        :key="boardKey"
        :table="tableWindow"
        :columns="allColumns"
        :card-column-ids="tableWindow.columnIds"
        :collapsed-group-keys="collapsedKeys"
        @update:collapsed-group-keys="emit('settings', { collapsedGroupKeys: $event })"
        :group-column-id="view.group?.columnId"
        :editor-registry="editorRegistry"
        :translate="translate"
        @open-row-detail="detailRow = $event"
        @update:group-column-id="emit('settings', { group: { columnId: $event } })"
        @update:card-column-ids="saveCardFields"
      />
      <BaseGalleryView
        ref="gallery"
        v-else-if="view?.type === 'gallery'"
        :key="groupWindowKey"
        :table="tableWindow"
        :columns="allColumns"
        :card-column-ids="tableWindow.columnIds"
        :group-column-id="view.group?.columnId ?? null"
        :group-date-unit="view.group?.dateUnit"
        :collapsed-group-keys="collapsedKeys"
        @update:group="saveGroup"
        @update:collapsed-group-keys="emit('settings', { collapsedGroupKeys: $event })"
        :cover-column-id="view.coverColumnId === undefined ? autoCover : view.coverColumnId"
        :editor-registry="editorRegistry"
        :translate="translate"
        @open-row-detail="detailRow = $event"
        @update:cover-column-id="emit('settings', { coverColumnId: $event })"
        @update:card-column-ids="saveCardFields"
      />
      <BaseGrid
        v-else
        ref="grid"
        :key="groupWindowKey"
        :collapsed-group-keys="collapsedKeys"
        :frozen-column-count="view?.frozenColumnCount"
        :insert-indicator="structure?.insertIndicator ?? null"
        :add-column-active="structure?.addColumnActive ?? false"
        @update:collapsed-group-keys="emit('settings', { collapsedGroupKeys: $event })"
        @update:frozen-column-count="emit('settings', { frozenColumnCount: $event })"
        @update:group="saveGroup"
        @update:order="emit('settings', { order: $event })"
        @filter-by-column="toolbar?.openFilterForColumn($event)"
        :recoverable-generation-batches="batches"
        @add-column="structure?.start($event)"
        @add-row="structure?.addRow()"
        @import-csv="emit('importCsv')"
        @open-model-settings="emit('openModelSettings')"
        @open-row-detail="detailRow = $event"
        :table="tableWindow"
        :hidden-columns="tableWindow.hiddenColumns"
        :active-detail-row-id="detailRow"
        :editor-registry="editorRegistry"
        :columns="columns"
        :row-height="rowHeight"
        :empty-text="emptyText"
        :translate="translate"
      />
      <BaseRecordDetailPanel
        v-if="detailRow && detailTable"
        :key="detailOccurrence"
        :table="detailTable"
        :row-id="detailRow"
        :columns="columns ?? []"
        :hidden-columns="tableWindow.hiddenColumns"
        :editor-registry="editorRegistry"
        :translate="translate"
        :restore-focus="restoreGridFocus"
        :view-name="view?.name"
        :hidden-fields-context="isGrid ? 'view' : 'cards'"
        :run-record-action="isGrid ? runGridRecordAction : undefined"
        @select-row="selectDetail"
        @add-column="anchorEl => structure?.start({ anchorEl })"
        @close="detailRow = null"
      />
    </div>
  </div>
  <section v-else class="base-table">
    <div>
      <p>{{ emptyText }}</p>
      <IconButton
        v-if="table?.source.columnOperations"
        :label="sharedComponentMessage('shared.dataGrid.addColumn')"
        @click="startEmptyAddColumn"
        ><AddIcon
      /></IconButton>
    </div>
  </section>
</template>

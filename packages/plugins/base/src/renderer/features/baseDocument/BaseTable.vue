<script setup lang="ts">
import { computed, shallowRef, onBeforeUnmount, provide, watch } from 'vue';
import { getLocalFileLinks } from '@plugin/renderer/localFileLinks';
import {
  FileLinksOverlays,
  currentFileManagerPlatform,
  fileLinksRuntimeKey,
  createFileLinkText,
  useFileLinks,
} from '../fileLinks';
import { handleTableShortcut } from '../../shared/functions/handleTableShortcut';
import { basePluginMeta } from '../../../shared/manifest/basePlugin';
import type { BaseGenerationSettings } from '../../../shared/definitions/generation';
import { BaseBoardView, resolveBoardGroupColumn } from '../board';
import { BaseGalleryView } from '../gallery';
import { useRecoveredGeneration } from './recoveredGeneration';
import { restoreVisibleSlots } from './visibleColumnSlots';
import { groupedDetail, resolveGroupKeyIdForCell, type GroupedDetailSource } from './groupedDetail';
import { cardFieldLayout } from './cardFieldLayout';
import { recordTitleColumn } from '../../../shared/features/baseDocument/recordTitle';
import { BaseRecordDetailPanel, useRecordDetailOpen } from '../recordDetail';
import { withSavedRelativeDates } from './useViewSettings';
import { useViewFind } from './useViewFind';
import { useLocalization } from '@app/localization';
import { showWorkspaceNotification } from '@plugin/renderer/workspaceRuntime';
import { CloseIcon } from '@linnya/renderer-ui/icons';
import { BaseButton, IconButton } from '@linnya/renderer-ui';
import {
  BaseGrid,
  BaseGridNoColumnsEmpty,
  BaseGridViewToolbar,
  useTableUndoNotifications,
  useTableUndoHistory,
  type BaseGridTableSource,
  type BaseQueryRowReader,
  type BaseGridColumn,
  type GridCellEditorRegistry,
  type BaseGridRowHeight,
  type GridRecordActionId,
} from '../grid';
import { baseText, gridMessage } from '../localization/messages';
import type { BaseFilter, BaseView } from '../../../shared/definitions/view';
import type { ViewSettings } from '../../../shared/features/baseDocument/layout';
import TableStructureActions from './TableStructureActions.vue';
import {
  BaseAgentReviewBar,
  useBaseAgentReview,
  BASE_REVIEW_SCROLL_INSET,
  type BaseReviewView,
} from '../agentReview';
import { BaseIngestPanel, useBaseIngestPanel } from '../ingest';
const props = defineProps<{
  initialRowId?: string;
  windowRevision?: number;
  reviewRevision?: number;
  emptyText: string;
  editorRegistry?: GridCellEditorRegistry;
  table?: BaseGridTableSource;
  /** 按给定查询读：详情读视图（不占网格的窗口缓存）、被筛掉的记录按全表回读、文件列整列扫描。 */
  tableRows: BaseQueryRowReader;
  view?: BaseView;
  autoCover?: string;
  columns?: readonly BaseGridColumn[];
  tableColumns: readonly BaseGridColumn[];
  rowHeight?: BaseGridRowHeight;
  toolbarFilter?: BaseView['filter'];
  onReloadLayout?: () => Promise<void>;
}>();
const emit = defineEmits<{
  editing: [active: boolean];
  settings: [patch: ViewSettings];
  openModelSettings: [kind: BaseGenerationSettings['kind']];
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
const restoreGridFocus = () => grid.value?.focusActiveCell();
watch(
  () => Boolean(grid.value?.getEditSession()),
  value => emit('editing', value),
  { flush: 'sync' }
);
onBeforeUnmount(() => emit('editing', false));
const { t } = useLocalization();
const translate = (key: string) => t(gridMessage(key));
const tableUndo = useTableUndoHistory({
  containerId: computed(() => props.table?.containerId ?? ''),
  source: computed(() => props.table?.source),
  translate: computed(() => translate),
});
const isGridMounted = computed(() =>
  Boolean(isGrid.value && tableWindow.value?.columnIds.length)
);
// 通过当前视图回写，才能同步清理行恢复状态、刷新缓存；删除最后一列后只有表级栈仍挂载。
useTableUndoNotifications(tableUndo, () => translate, () => activeView.value?.undo() ?? tableUndo.undo());
const gridBatchSelection = computed(() =>
  isGrid.value ? (grid.value?.getBatchSelectionState() ?? null) : null
);
// 全窗失效时更新查询，让网格刷新缓存并保留用户刚获得的恢复回执。
const windowSorts = shallowRef<BaseGridTableSource['sorts']>();
watch(
  [() => props.table?.sorts, () => props.windowRevision],
  ([sorts]) => {
    windowSorts.value = [...(sorts ?? [])];
  },
  { immediate: true, flush: 'sync' }
);
const tableWindow = computed(() => props.table && (isGrid.value
  ? { ...props.table, windowRevision: props.windowRevision }
  : { ...props.table, sorts: windowSorts.value }));
const detailController = useRecordDetailOpen({
  resolveTable: () => detailTable.value,
  tableRows: () => props.tableRows,
  columns: () => props.columns ?? [],
  hiddenColumns: () => tableWindow.value?.hiddenColumns ?? [],
  resolveTargetOccurrenceKey: rowId => {
    const group = props.view?.type === 'grid' && props.view.group;
    const handle = grid.value;
    if (!group || !handle) return null;
    return resolveGroupKeyIdForCell(handle.getGroups(), handle.getSelectionState().active, rowId);
  },
  resolveCurrentOccurrenceKey: rowId =>
    groupedDetailSource.value?.getCurrentGroupKeyId(rowId) ?? null,
  prepareOpenFromView: () => {
    groupedDetailSource.value?.preferActiveGroup();
  },
});
const detailRow = detailController.detailRow;
const ingestPanel = useBaseIngestPanel({
  containerId: () => props.table?.containerId,
  ingestPort: () => props.table?.source.ingest,
  columnOperations: () => props.table?.source.columnOperations,
  getLayoutRevision: () => props.table?.source.layoutTarget?.expectedLayoutRevision ?? 0,
  getColumnTagId: columnId => allColumns.value.find(col => col.id === columnId)?.tagId,
  onLayoutChanged: () => props.onReloadLayout?.(),
  translate: () => translate,
});
function openIngestPanel(focusSourceId?: string): void {
  detailController.close();
  ingestPanel.open(focusSourceId);
}
watch(detailController.active, active => {
  if (active && ingestPanel.isOpen.value) ingestPanel.close();
});
watch(
  () => props.table?.containerId,
  () => {
    ingestPanel.close();
  }
);
watch(
  () => props.reviewRevision,
  () => {
    if (ingestPanel.isOpen.value && !ingestPanel.busy.value) {
      void ingestPanel.refresh();
    }
  }
);
const groupedDetailSource = computed<GroupedDetailSource | null>(() => {
  const table = tableWindow.value;
  if (!table || !detailController.active.value) return null;
  const group = props.view?.type === 'grid' && props.view.group;
  const handle = grid.value;
  if (!group || !handle) return null;
  return groupedDetail(detailViewSource(table), group, handle.getGroups(), () => handle.getSelectionState().active);
});
/**
 * 详情按当前视图读位置和上下条，但不经过网格的窗口缓存（缓存只留最近几块，详情每切一条就会挤掉网格的块）：
 * 读法换成按给定查询读，详情自己带上完整的视图查询（buildViewRowQuery）。
 */
function detailViewSource(table: BaseGridTableSource): BaseGridTableSource['source'] {
  const rows = props.tableRows;
  return { ...table.source, readWindow: rows.readWindow, count: rows.count, locate: rows.locate };
}
const detailTable = computed(() => {
  const table = tableWindow.value;
  if (!table || !detailController.active.value) return;
  return { ...table, source: groupedDetailSource.value ?? detailViewSource(table) };
});
watch(
  () => props.initialRowId,
  id => {
    if (id) detailController.openFromView(id);
  },
  { immediate: true, flush: 'post' }
);
watch(
  () => props.view?.id,
  () => {
    detailController.close();
  }
);
const reviewView = computed<BaseReviewView | undefined>(() => {
  const table = tableWindow.value;
  if (!table) return;
  return {
    query: {
      containerId: table.containerId,
      filter: table.filter,
      sorts: table.sorts ?? [],
      asOf: table.asOf,
      groupDateUnit: table.groupDateUnit,
    },
    columns: table.columnIds,
    groups: activeView.value?.getVisibleRowGroups(),
  };
});
const review = useBaseAgentReview({
  containerId: () => props.table?.containerId,
  port: () => props.table?.source.agentReview,
  recordRevision: () => props.reviewRevision,
  view: () => reviewView.value,
  async reveal(target) {
    const handle = grid.value;
    if (handle) {
      const located = await handle.focusCellById(target.rowId, target.columnId);
      if (located === 'blocked') return 'blocked';
      return located === 'focused' ? 'viewed' : 'unavailable';
    }
    detailController.openFromView(target.rowId);
    return 'detail';
  },
});
// 审阅条浮在内容底部；三种视图滚到底时都要让出它的高度，最后一行或最后一张卡才不会被盖住。
const reviewInset = computed(() => (review.active.value ? BASE_REVIEW_SCROLL_INSET : 0));
const reviewColumns = computed(() =>
  new Map(allColumns.value.map(column => [column.id, column.label]))
);
// 详情“更多”菜单的动作交给当前活动视图（表格/看板/画廊）执行，共享行操作与宿主撤销提示。
function runActiveRecordAction(
  record: { readonly rowId: string; readonly version: number },
  action: GridRecordActionId
): Promise<string | null> {
  return activeView.value?.runRecordAction?.(record, action) ?? Promise.resolve(null);
}
const allColumns = computed(() => [
  ...(props.columns ?? []),
  ...(props.table?.hiddenColumns ?? []),
]);
const recordTitle = computed(() =>
  recordTitleColumn(props.tableColumns, props.columns ?? [])
);
// 文件列：表格页持有一份运行时（状态缓存、等你确认的统计、整批修复），网格、详情、卡片注入使用。
// 统计和整批修复读全表数据源，不受当前视图筛选影响；写入进同一个撤销栈。
const fileLinks = useFileLinks({
  port: getLocalFileLinks(basePluginMeta.id),
  platform: currentFileManagerPlatform(),
  translate: () => translate,
  table: () => {
    const table = props.table;
    if (!table) return undefined;
    return {
      containerId: table.containerId,
      source: table.source,
      rows: props.tableRows,
      columns: allColumns.value.map(column => ({ id: column.id, label: column.label, type: column.type })),
    };
  },
  recordRevision: () => [props.reviewRevision, props.windowRevision],
  recordUndo: cells => tableUndo.recordStep({ kind: 'cellWrites', cells }),
  undoLast: () => tableUndo.undo(),
});
provide(fileLinksRuntimeKey, fileLinks.runtime);
const fileLinkText = computed(() => createFileLinkText(translate, fileLinks.runtime.platform));
const pendingFiles = fileLinks.runtime.pendingBanner;
const { batches, error: generationError } = useRecoveredGeneration(() => props.table);
watch(generationError, message => {
  if (message) showWorkspaceNotification(message, 'error');
});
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
    emit('settings', {
      visibleColumns: cardFieldLayout(props.view, ids, recordTitle.value?.id ?? null),
    });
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
function startEmptyAddColumn(anchorEl: HTMLElement | null) {
  structure.value?.start(anchorEl ? { anchorEl } : undefined);
}
// 工具条与列头菜单改的是同一份筛选，都从这里保存。
function saveFilter(next: BaseFilter) {
  emit('settings', { filter: withSavedRelativeDates(props.toolbarFilter ?? props.view?.filter, next) });
}
function clearActiveFilter() {
  emit('settings', { filter: { kind: 'all', terms: [], relativeDates: [] } });
}
async function handleAddRow() {
  const created = await structure.value?.addRow();
  if (!created?.rowId) return;
  if (isGrid.value) {
    await grid.value?.focusRowById(created.rowId, { selectFirstCell: true });
  }
}
const { find, closeFind } = useViewFind(
  activeView,
  () => grid.value?.getGroups(),
  () => props.view,
  findText => emit('settings', { findText })
);

function dismissCellSelection() {
  grid.value?.dismissCellSelection();
}

function handleToolbarUndo(): void {
  const view = activeView.value;
  if (!view) return;
  view.focusContent();
  void view.undo();
}

function handleToolbarRedo(): void {
  const view = activeView.value;
  if (!view) return;
  view.focusContent();
  void view.redo();
}

function handleBatchCopy(): void {
  if (!grid.value) return;
  grid.value.focusContent();
  void grid.value.batchCopyCheckedRows();
}

function handleBatchDelete(): void {
  if (!grid.value) return;
  grid.value.focusContent();
  void grid.value.batchDeleteCheckedRows();
}

/**
 * 接住焦点停在页签、工具条等视图以外位置时的查找、撤销和重做，否则切换视图或拖动后要先点一下内容才有反应。
 * 视图里面的按键由视图自己处理：只有它知道是否正在编辑单元格。
 */
function handleShortcut(event: KeyboardEvent): void {
  const view = activeView.value;
  if (!view) return;
  if (event.target instanceof Element && event.target.closest('.base-grid, .base-board, .base-gallery')) return;
  handleTableShortcut(event, { openFind: view.openFind, undo: view.undo, redo: view.redo });
}

defineExpose({ dismissCellSelection, handleShortcut, openIngestPanel });
</script>
<template>
  <TableStructureActions
    ref="structure"
    v-if="table?.source.columnOperations"
    :table="table"
    :columns="allColumns"
    :translate="translate"
    @column-created="onColumnCreated"
    @open-row-detail="detailController.openFromView"
  />
  <div
    v-if="!table?.columnIds.length && table?.invalidReferences?.length"
    class="base-grid__invalid-refs"
    role="status"
    data-invalid-references="true"
  >
    <p
      v-for="ref in table.invalidReferences"
      :key="ref.usage + ref.columnId"
      class="base-grid__invalid-ref-item"
      :data-invalid-ref-usage="ref.usage"
    >
      {{ t({ ...baseText(`base.view.invalid.${ref.usage}`), params: { field: ref.label } }) }}
    </p>
  </div>
  <!-- 文件授权是待处理的列状态。保留本次打开期间的关闭语义，在用户点击时同步发起系统确认。 -->
  <div v-if="pendingFiles" class="base-table__operation" role="status">
    {{ fileLinkText('base.file.pending.banner', { column: pendingFiles.label, count: pendingFiles.count }) }}
    <BaseButton variant="plain" tone="accent" size="sm" @click="fileLinks.runtime.confirmColumn(pendingFiles.columnId)">
      {{ fileLinkText('base.file.pending.confirm') }}
    </BaseButton>
    <IconButton size="xs" variant="ghost" :label="fileLinkText('base.file.pending.dismiss')"
      @click="fileLinks.runtime.dismissPendingBanner(pendingFiles.columnId)">
      <CloseIcon />
    </IconButton>
  </div>
  <!-- 工具条与网格同属表格区：放大查看的详情盖住整个表格区，窄时浮起的详情也以它的宽度判断。 -->
  <div
    v-if="tableWindow && (tableWindow.columnIds.length || (view && view.type !== 'grid'))"
    class="base-document__table-area"
    @mousedown.left.self="dismissCellSelection"
  >
    <BaseGridViewToolbar
      ref="toolbar"
      :show-add-record="Boolean(tableWindow.source.operations?.addRow)"
      @add-record="void handleAddRow()"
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
      :batch-selection="gridBatchSelection"
      @undo="handleToolbarUndo"
      @redo="handleToolbarRedo"
      @batch:edit="grid?.openBatchEditDialog()"
      @batch:copy="handleBatchCopy"
      @batch:delete="handleBatchDelete"
      @batch:clear="grid?.clearCheckedRows()"
      :translate="translate"
      @update:filter="saveFilter"
      @update:order="emit('settings', { order: $event })"
      @update:group="saveGroup"
      @group:fold="grid?.setAllGroupsCollapsed($event)"
      @find:open="activeView?.openFind()"
      @find:close="closeFind"
      @find:query="find"
      @find:next="activeView?.nextFindMatch()"
      @find:prev="activeView?.prevFindMatch()"
    />
    <div
      class="base-document__grid-detail"
      :style="{ '--base-review-inset': `${reviewInset}px` }"
      @mousedown.left.self="dismissCellSelection"
    >
      <BaseBoardView
        ref="board"
        v-if="view?.type === 'kanban'"
        :key="boardKey"
        :table="tableWindow"
        :columns="allColumns"
        :card-column-ids="tableWindow.columnIds"
        :title-column-id="recordTitle?.id ?? null"
        :collapsed-group-keys="collapsedKeys"
        @update:collapsed-group-keys="emit('settings', { collapsedGroupKeys: $event })"
        :group-column-id="view.group?.columnId"
        :editor-registry="editorRegistry"
        :translate="translate"
        @open-row-detail="detailController.openFromView"
        @update:group-column-id="emit('settings', { group: { columnId: $event } })"
        @update:card-column-ids="saveCardFields"
        @clear-filter="clearActiveFilter"
      />
      <BaseGalleryView
        ref="gallery"
        v-else-if="view?.type === 'gallery'"
        :key="groupWindowKey"
        :table="tableWindow"
        :columns="allColumns"
        :card-column-ids="tableWindow.columnIds"
        :title-column-id="recordTitle?.id ?? null"
        :group-column-id="view.group?.columnId ?? null"
        :group-date-unit="view.group?.dateUnit"
        :collapsed-group-keys="collapsedKeys"
        @update:group="saveGroup"
        @update:collapsed-group-keys="emit('settings', { collapsedGroupKeys: $event })"
        :cover-column-id="view.coverColumnId === undefined ? autoCover : view.coverColumnId"
        :editor-registry="editorRegistry"
        :translate="translate"
        @open-row-detail="detailController.openFromView"
        @update:cover-column-id="emit('settings', { coverColumnId: $event })"
        @update:card-column-ids="saveCardFields"
        @clear-filter="clearActiveFilter"
      />
      <!-- 画廊和看板切回时复用网格已发布的窗口，重新接纳期间仍有旧行可显示。 -->
      <KeepAlive>
        <BaseGrid
          v-if="isGrid"
          ref="grid"
          :collapsed-group-keys="collapsedKeys"
          :frozen-column-count="view?.frozenColumnCount"
          :insert-indicator="structure?.insertIndicator ?? null"
          :add-column-active="structure?.addColumnActive ?? false"
          @update:collapsed-group-keys="emit('settings', { collapsedGroupKeys: $event })"
          @update:frozen-column-count="emit('settings', { frozenColumnCount: $event })"
          @update:group="saveGroup"
          @update:order="emit('settings', { order: $event })"
          @filter-by-column="toolbar?.openFilterForColumn($event)"
          :filter="toolbarFilter ?? view?.filter"
          @update:filter="saveFilter"
          @manage-ingest-source="openIngestPanel"
          :recoverable-generation-batches="batches"
          :bottom-inset="reviewInset"
          @add-column="structure?.start($event)"
          @add-row="void handleAddRow()"
          @clear-filter="clearActiveFilter"
          :show-import-csv="true"
          @import-csv="emit('importCsv')"
          @open-model-settings="emit('openModelSettings', $event)"
          @open-row-detail="detailController.openFromView"
          @open-cell="review.openCell"
          :table="tableWindow"
          :table-rows="tableRows"
          :hidden-columns="tableWindow.hiddenColumns"
          :active-detail-row-id="detailRow"
          :editor-registry="editorRegistry"
          :columns="columns"
          :title-column-id="recordTitle?.id ?? null"
          :row-height="rowHeight"
          :empty-text="emptyText"
          :external-batch-bar="true"
          :translate="translate"
        >
          <template v-if="review.active.value" #bottom-overlay>
            <BaseAgentReviewBar
              class="base-agent-review--grid"
              :review="review"
              :columns="reviewColumns"
            />
          </template>
        </BaseGrid>
      </KeepAlive>
      <BaseRecordDetailPanel
        v-if="detailRow && detailTable"
        :table="detailTable"
        :table-rows="tableRows"
        :row-id="detailRow"
        :preloaded="detailController.preloaded.value"
        :columns="columns ?? []"
        :hidden-columns="tableWindow.hiddenColumns"
        :title-column-id="recordTitle?.id ?? null"
        :editor-registry="editorRegistry"
        :translate="translate"
        :restore-focus="restoreGridFocus"
        :view-name="view?.name"
        :hidden-fields-context="isGrid ? 'view' : 'cards'"
        :run-record-action="runActiveRecordAction"
        @select-row="detailController.selectFromPanel"
        @row-opened="review.openRecord"
        @cell-opened="review.openCell"
        @add-column="anchorEl => structure?.start({ anchorEl })"
        @close="detailController.close"
      />
      <BaseIngestPanel
        v-if="ingestPanel.isOpen.value"
        :controller="ingestPanel"
        :can-toggle-locks="Boolean(tableWindow.source.columnOperations)"
        :translate="translate"
      />
    </div>
    <BaseAgentReviewBar v-if="!isGridMounted && review.active.value" :review="review" :columns="reviewColumns" />
    <FileLinksOverlays :controller="fileLinks" :translate="translate" />
  </div>
  <div v-else class="base-document__grid-detail">
    <section class="base-table">
      <BaseGridNoColumnsEmpty
        :can-add-column="Boolean(table?.source.columnOperations)"
        :text="emptyText"
        :translate="translate"
        @add-column="startEmptyAddColumn"
      />
      <BaseAgentReviewBar v-if="review.active.value" :review="review" :columns="reviewColumns" />
    </section>
    <BaseIngestPanel
      v-if="ingestPanel.isOpen.value"
      :controller="ingestPanel"
      :can-toggle-locks="Boolean(table?.source.columnOperations)"
      :translate="translate"
    />
  </div>
</template>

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
import { basePluginMeta } from '../../../shared/manifest/basePlugin';
import { BaseBoardView, resolveBoardGroupColumn } from '../board';
import { BaseGalleryView } from '../gallery';
import { useRecoveredGeneration } from './recoveredGeneration';
import { restoreVisibleSlots } from './visibleColumnSlots';
import { groupedDetail, resolveGroupKeyIdForCell, type GroupedDetailSource } from './groupedDetail';
import { cardFieldLayout } from './cardFieldLayout';
import { BaseRecordDetailPanel, useRecordDetailOpen } from '../recordDetail';
import { withSavedRelativeDates } from './useViewSettings';
import { useViewFind } from './useViewFind';
import { useLocalization } from '@app/localization';
import { useSharedComponentLocalization } from '@linnya/renderer-ui/localization';
import { CloseIcon } from '@linnya/renderer-ui/icons';
import { BaseButton, IconButton, NotificationBar } from '@linnya/renderer-ui';
import {
  BaseGrid,
  BaseGridNoColumnsEmpty,
  BaseGridViewToolbar,
  formatGridMessage,
  useFloatingNoticeLift,
  useTableUndoHistory,
  type BaseGridTableSource,
  type BaseQueryRowReader,
  type BaseGridColumn,
  type GridCellEditorRegistry,
  type BaseGridRowHeight,
  type GridRecordActionId,
} from '../grid';
import { baseText, gridMessage } from '../localization/messages';
import type { BaseView } from '../../../shared/definitions/view';
import type { ViewSettings } from '../../../shared/features/baseDocument/layout';
import TableStructureActions from './TableStructureActions.vue';
import {
  BaseAgentReviewBar,
  useBaseAgentReview,
  BASE_REVIEW_SCROLL_INSET,
  type BaseReviewView,
} from '../agentReview';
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
  rowHeight?: BaseGridRowHeight;
  toolbarFilter?: BaseView['filter'];
}>();
const emit = defineEmits<{
  editing: [active: boolean];
  settings: [patch: ViewSettings];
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
const restoreGridFocus = () => grid.value?.focusActiveCell();
watch(
  () => Boolean(grid.value?.getEditSession()),
  value => emit('editing', value),
  { flush: 'sync' }
);
onBeforeUnmount(() => emit('editing', false));
const { t } = useLocalization();
const { sharedComponentMessage } = useSharedComponentLocalization();
const translate = (key: string) => t(gridMessage(key));
const tableUndo = useTableUndoHistory({
  containerId: computed(() => props.table?.containerId ?? ''),
  source: computed(() => props.table?.source),
  translate: computed(() => translate),
});
const isGridMounted = computed(() =>
  Boolean(isGrid.value && tableWindow.value?.columnIds.length)
);
const fallbackFloatingNotice = computed(() => {
  const structureError =
    structure.value && !structure.value.open && structure.value.error ? structure.value.error : '';
  if (structureError) {
    return {
      isError: true,
      kind: 'notice' as const,
      text: structureError,
      actionLabel: null,
      onAction: null,
      onDismiss: () => structure.value?.clearError(),
    };
  }
  if (generationError.value) {
    return {
      isError: true,
      kind: 'notice' as const,
      text: generationError.value,
      actionLabel: null,
      onAction: null,
      onDismiss: () => clearGenerationError(),
    };
  }
  if (isGridMounted.value) return null;
  // 看板、画廊没有网格的提示条：文件列的结果和“等你确认”在这里显示。
  const fileNotice = fileLinks.runtime.notice.value;
  if (fileNotice) {
    return {
      isError: fileNotice.isError,
      kind: 'notice' as const,
      text: fileNotice.text,
      actionLabel: null,
      onAction: null,
      onDismiss: () => fileLinks.runtime.clearNotice(),
    };
  }
  const deletePrompt = tableUndo.deletePrompt.value;
  if (deletePrompt) {
    return {
      isError: false,
      kind: deletePrompt.kind === 'column' ? ('delete-column' as const) : ('delete-rows' as const),
      text:
        deletePrompt.kind === 'column'
          ? formatGridMessage(translate, 'base.grid.column.deletedPrompt', {
              column: deletePrompt.columnLabel,
            })
          : formatGridMessage(translate, 'base.grid.row.restorePrompt', {
              count: deletePrompt.count,
            }),
      actionLabel: formatGridMessage(translate, 'base.grid.row.restoreAction'),
      onAction: () => {
        void tableUndo.undoDeletePrompt();
      },
      onDismiss: () => tableUndo.clearDeletePrompt(),
    };
  }
  const notice = tableUndo.notice.value;
  if (notice && props.view?.type !== 'kanban') {
    return {
      isError: tableUndo.noticeIsError.value,
      kind: 'notice' as const,
      text: notice,
      actionLabel: null,
      onAction: null,
      onDismiss: () => tableUndo.clearNotice(),
    };
  }
  const pending = fileLinks.runtime.pendingBanner.value;
  if (pending) {
    return {
      isError: false,
      kind: 'file-pending' as const,
      text: fileLinkText.value('base.file.pending.banner', { column: pending.label, count: pending.count }),
      actionLabel: fileLinkText.value('base.file.pending.confirm'),
      // 在按钮点击里同步交给 Host 弹系统确认框。
      onAction: () => fileLinks.runtime.confirmColumn(pending.columnId),
      onDismiss: () => fileLinks.runtime.dismissPendingBanner(pending.columnId),
    };
  }
  return null;
});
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
// 看板、画廊和空表时 Agent 审阅条由这里渲染（网格里的审阅条在网格内部，由网格自己排布）。
// 这里的兜底提示层和看板、画廊自己的卡片操作提示都要避开它：放不开时提示抬到审阅条上方。
// 审阅条是表格区（或空表区）的直接子元素；在 DOM 更新后按显示条件重新取一次。
const tableArea = shallowRef<HTMLElement | null>(null);
const emptyTable = shallowRef<HTMLElement | null>(null);
const fallbackReview = shallowRef<HTMLElement | null>(null);
watch(
  [() => review.active.value && !isGridMounted.value, tableArea, emptyTable],
  ([shown, area, empty]) => {
    const host = area ?? empty;
    fallbackReview.value = shown ? (host?.querySelector<HTMLElement>(':scope > .base-agent-review') ?? null) : null;
  },
  { immediate: true, flush: 'post' }
);
const fallbackNoticeLayer = shallowRef<HTMLElement | null>(null);
useFloatingNoticeLift({ layer: () => fallbackNoticeLayer.value, review: () => fallbackReview.value });
const reviewColumns = computed(() =>
  new Map(allColumns.value.map(column => [column.id, column.label]))
);
// 详情“更多”菜单的动作交给当前活动视图（表格/看板/画廊）执行，共享行操作与底部浮层撤回提示。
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
const {
  batches,
  error: generationError,
  clearError: clearGenerationError,
} = useRecoveredGeneration(() => props.table);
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
function startEmptyAddColumn(anchorEl: HTMLElement | null) {
  structure.value?.start(anchorEl ? { anchorEl } : undefined);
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

defineExpose({ dismissCellSelection });
</script>
<template>
  <TableStructureActions
    ref="structure"
    v-if="table?.source.columnOperations"
    :table="table"
    :columns="allColumns"
    :translate="translate"
    @column-created="onColumnCreated"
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
  <!-- 工具条与网格同属表格区：放大查看的详情盖住整个表格区，窄时浮起的详情也以它的宽度判断。 -->
  <div
    v-if="tableWindow && (tableWindow.columnIds.length || (view && view.type !== 'grid'))"
    ref="tableArea"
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
      @undo="activeView?.undo()"
      @redo="activeView?.redo()"
      @batch:edit="grid?.openBatchEditDialog()"
      @batch:copy="void grid?.batchCopyCheckedRows()"
      @batch:delete="void grid?.batchDeleteCheckedRows()"
      @batch:clear="grid?.clearCheckedRows()"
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
    <div class="base-document__grid-detail" @mousedown.left.self="dismissCellSelection">
      <BaseBoardView
        ref="board"
        :bottom-overlay="fallbackReview"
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
        @open-row-detail="detailController.openFromView"
        @update:group-column-id="emit('settings', { group: { columnId: $event } })"
        @update:card-column-ids="saveCardFields"
        @clear-filter="clearActiveFilter"
      />
      <BaseGalleryView
        ref="gallery"
        :bottom-overlay="fallbackReview"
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
          :recoverable-generation-batches="batches"
          :bottom-inset="review.active.value ? BASE_REVIEW_SCROLL_INSET : 0"
          @add-column="structure?.start($event)"
          @add-row="void handleAddRow()"
          @clear-filter="clearActiveFilter"
          :show-import-csv="true"
          @import-csv="emit('importCsv')"
          @open-model-settings="emit('openModelSettings')"
          @open-row-detail="detailController.openFromView"
          @open-cell="review.openCell"
          :table="tableWindow"
          :table-rows="tableRows"
          :hidden-columns="tableWindow.hiddenColumns"
          :active-detail-row-id="detailRow"
          :editor-registry="editorRegistry"
          :columns="columns"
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
    </div>
    <BaseAgentReviewBar v-if="!isGridMounted && review.active.value" :review="review" :columns="reviewColumns" />
    <FileLinksOverlays :controller="fileLinks" :translate="translate" />
    <div
      v-if="fallbackFloatingNotice"
      ref="fallbackNoticeLayer"
      class="base-table__floating-notice-layer"
      :data-delete-undo-notice="
        fallbackFloatingNotice.kind === 'delete-column' ||
        fallbackFloatingNotice.kind === 'delete-rows'
          ? fallbackFloatingNotice.kind
          : undefined
      "
    >
      <NotificationBar
        :visible="true"
        :message="fallbackFloatingNotice.text"
        :type="fallbackFloatingNotice.isError ? 'error' : 'info'"
        position="container"
        :right="16"
      >
        <template #actions>
          <BaseButton
            v-if="fallbackFloatingNotice.actionLabel && fallbackFloatingNotice.onAction"
            variant="plain"
            tone="accent"
            size="sm"
            :data-grid-notice-action="fallbackFloatingNotice.kind"
            @click="fallbackFloatingNotice.onAction"
          >
            {{ fallbackFloatingNotice.actionLabel }}
          </BaseButton>
          <IconButton
            size="xs"
            variant="ghost"
            :label="sharedComponentMessage('shared.modal.close')"
            data-grid-notice-dismiss="true"
            @click="fallbackFloatingNotice.onDismiss"
          >
            <CloseIcon />
          </IconButton>
        </template>
      </NotificationBar>
    </div>
  </div>
  <section v-else ref="emptyTable" class="base-table">
    <BaseGridNoColumnsEmpty
      :can-add-column="Boolean(table?.source.columnOperations)"
      :text="emptyText"
      :translate="translate"
      @add-column="startEmptyAddColumn"
    />
    <BaseAgentReviewBar v-if="review.active.value" :review="review" :columns="reviewColumns" />
    <div
      v-if="fallbackFloatingNotice"
      ref="fallbackNoticeLayer"
      class="base-table__floating-notice-layer"
      :data-delete-undo-notice="
        fallbackFloatingNotice.kind === 'delete-column' ||
        fallbackFloatingNotice.kind === 'delete-rows'
          ? fallbackFloatingNotice.kind
          : undefined
      "
    >
      <NotificationBar
        :visible="true"
        :message="fallbackFloatingNotice.text"
        :type="fallbackFloatingNotice.isError ? 'error' : 'info'"
        position="container"
        :right="16"
      >
        <template #actions>
          <BaseButton
            v-if="fallbackFloatingNotice.actionLabel && fallbackFloatingNotice.onAction"
            variant="plain"
            tone="accent"
            size="sm"
            :data-grid-notice-action="fallbackFloatingNotice.kind"
            @click="fallbackFloatingNotice.onAction"
          >
            {{ fallbackFloatingNotice.actionLabel }}
          </BaseButton>
          <IconButton
            size="xs"
            variant="ghost"
            :label="sharedComponentMessage('shared.modal.close')"
            data-grid-notice-dismiss="true"
            @click="fallbackFloatingNotice.onDismiss"
          >
            <CloseIcon />
          </IconButton>
        </template>
      </NotificationBar>
    </div>
  </section>
</template>

import { readRowsByQuery } from '../features/rowWindowTransport/queryRowReader';
import { registerMessageCatalogs, useLocalization } from '@app/localization';
import type { BaseFilter, BaseView, BaseViewOrder } from '@plugin/base/shared';
import { SHARED_COMPONENT_LOCALIZATION_PORT_KEY } from '@linnya/renderer-ui/localization';
import { createPinia } from 'pinia';
import { computed, createApp, defineComponent, h, shallowRef } from 'vue';
import {
  BASE_GRID_DEFAULT_COLUMN_WIDTH,
  BaseGrid,
  BaseGridNewColumnPopover,
  BaseGridViewToolbar,
  recordTableUndoStep,
  type BaseGridAddColumnRequest,
  type BaseGridColumn,
  type BaseGridNewColumnPlacement,
  type BaseGridNewColumnSubmitPayload,
  type BaseGridRowHeight,
  type BaseGridTableSource,
  type GridClipboardPayload,
} from '../features/grid';
import '../features/baseDocument/baseTable.css';
import '../features/grid/styles/baseGrid.css';
import { BaseBoardView, type BaseBoardExposedHandle } from '../features/board';
import '../features/board/styles/baseBoard.css';
import { BaseGalleryView, type BaseGalleryExposedHandle } from '../features/gallery';
import '../features/gallery/styles/baseGallery.css';
import { BaseRecordDetailPanel } from '../features/recordDetail';
import '../features/recordDetail/styles/baseRecordDetail.css';
import { baseMessages, baseText } from '../features/localization/messages';
import { createAllTypesDevPreset } from './devAllTypesPreset';
import { installDevHostBlockColors } from './devBlockColors';
import { applyDevVisibleColumns, createDevGridFixture } from './devGridAdapter';
import type { BaseGridDevHandle } from './devHandleTypes';
import { createDevProjectManagementApp } from './devProjectManagementFixture';
import { enhanceDevPresetForR8 } from './devR8Features';
import { createDevViewTabsHarness, resolveDevCardColumnIds } from './devViewTabsState';
import { recordTitleColumn } from '../../shared/features/baseDocument/recordTitle';

declare global {
  interface Window {
    baseFixture: ReturnType<typeof createDevGridFixture>;
    baseGridDev?: BaseGridDevHandle;
    baseBoardDev?: BaseBoardExposedHandle;
    baseGalleryDev?: BaseGalleryExposedHandle;
  }
}

function parseRowHeight(raw: string | null): BaseGridRowHeight {
  const parsed = Number(raw);
  if (parsed === 56 || parsed === 88 || parsed === 128) return parsed;
  return 36;
}

function parseTheme(raw: string | null): 'light' | 'dark' | 'moon-blue' {
  if (raw === 'dark' || raw === 'moon-blue') return raw;
  return 'light';
}

const params = new URLSearchParams(location.search);
document.documentElement.dataset.linnyaUiTheme = parseTheme(params.get('theme'));
installDevHostBlockColors();

const rowHeightRef = shallowRef<BaseGridRowHeight>(parseRowHeight(params.get('rowHeight')));
const rawFrozenCols = Number(params.get('frozenCols'));
const frozenColumnCountRef = shallowRef<number | undefined>(
  Number.isInteger(rawFrozenCols) && rawFrozenCols >= 1 ? rawFrozenCols : undefined
);
const prefetchEnabled = params.get('prefetch') !== '0';
const readonlyColumnId = params.get('readonlyCol');
const stalePreviewOnce = params.get('stalePreviewOnce') === '1';
const showToolbar = params.get('toolbar') === '1';
const initialGroupColumnId = params.get('groupBy') || undefined;
const initialDetailRowId = params.get('detailRow') || null;
const initialHiddenColIds = new Set(
  (params.get('hiddenCols') ?? '')
    .split(',')
    .map(item => item.trim())
    .filter(Boolean)
);
const withInvalidRefs = params.get('invalidRefs') === '1';
const withStatusColumn = params.get('statusCol') === '1';
const isAllTypesPreset = params.get('preset') === 'allTypes';
const rawView = params.get('view');
const isProjectManagementView = rawView === 'projectManagement';
const viewMode: 'grid' | 'board' | 'gallery' =
  rawView === 'board' ? 'board' : rawView === 'gallery' ? 'gallery' : 'grid';
const rawImageShape = params.get('imageShape');
const r8Flags = {
  withAi: params.get('ai') === '1',
  missingImageModel: params.get('missingImageModel') === '1',
  withTasks: params.get('tasks') === '1',
  imageShapeKind: rawImageShape === 'size' ? ('size' as const) : ('aspect_ratio' as const),
  deferredStopDrain: params.get('stoppingDemo') === '1',
  withRecoveredBatch: params.get('recoveredBatch') === '1',
};

const allColumnsRef = shallowRef<readonly BaseGridColumn[]>([]);
const columnsRef = shallowRef<readonly BaseGridColumn[]>([]);
const hiddenColumnsRef = shallowRef<readonly BaseGridColumn[]>([]);
const titleColumnIdRef = computed(
  () => recordTitleColumn(allColumnsRef.value, columnsRef.value)?.id ?? null
);
let previousColumnSnapshot: {
  readonly all: readonly BaseGridColumn[];
  readonly visible: readonly BaseGridColumn[];
  readonly hidden: readonly BaseGridColumn[];
} | null = null;

function rememberColumnSnapshot(): void {
  previousColumnSnapshot = {
    all: allColumnsRef.value,
    visible: columnsRef.value,
    hidden: hiddenColumnsRef.value,
  };
}

const fixture = createDevGridFixture({
  rows: Number(params.get('rows') ?? 100000),
  columns: Number(params.get('columns') ?? 12),
  delayMs: Number(params.get('delayMs') ?? 0),
  stalePreviewOnce,
  onSaveViewColumns: visibleColumns => {
    const next = applyDevVisibleColumns(allColumnsRef.value, visibleColumns);
    columnsRef.value = next.visible;
    hiddenColumnsRef.value = next.hidden;
  },
  onColumnChange: change => {
    if (change.kind === 'undo') {
      if (previousColumnSnapshot) {
        allColumnsRef.value = previousColumnSnapshot.all;
        columnsRef.value = previousColumnSnapshot.visible;
        hiddenColumnsRef.value = previousColumnSnapshot.hidden;
        previousColumnSnapshot = null;
      }
      return;
    }
    rememberColumnSnapshot();
    if (change.kind === 'create') {
      const created: BaseGridColumn = {
        id: change.columnId,
        label: change.name,
        type: change.type,
        width: BASE_GRID_DEFAULT_COLUMN_WIDTH,
        ...(change.taskRole ? { taskRole: change.taskRole } : {}),
        ...(change.options ? { options: change.options } : {}),
        ...(change.unclaimableOptionIds ? { unclaimableOptionIds: change.unclaimableOptionIds } : {}),
        ...(change.settings ? { settings: change.settings } : {}),
        ...(change.targetTableId ? { targetTableId: change.targetTableId } : {}),
      };
      const insertAt = (list: readonly BaseGridColumn[]) => {
        if (!change.placement) return [...list, created];
        const idx = list.findIndex(col => col.id === change.placement!.anchorColumnId);
        if (idx < 0) return [...list, created];
        const pos = idx + (change.placement.side === 'right' ? 1 : 0);
        return [...list.slice(0, pos), created, ...list.slice(pos)];
      };
      allColumnsRef.value = insertAt(allColumnsRef.value);
      columnsRef.value = insertAt(columnsRef.value);
    } else if (change.kind === 'rename') {
      const applyRename = (list: readonly BaseGridColumn[]) =>
        list.map(col => (col.id === change.columnId ? { ...col, label: change.name } : col));
      allColumnsRef.value = applyRename(allColumnsRef.value);
      columnsRef.value = applyRename(columnsRef.value);
      hiddenColumnsRef.value = applyRename(hiddenColumnsRef.value);
    } else if (change.kind === 'remove') {
      allColumnsRef.value = allColumnsRef.value.filter(col => col.id !== change.columnId);
      columnsRef.value = columnsRef.value.filter(col => col.id !== change.columnId);
      hiddenColumnsRef.value = hiddenColumnsRef.value.filter(col => col.id !== change.columnId);
    } else if (change.kind === 'options') {
      const applyOpts = (list: readonly BaseGridColumn[]) =>
        list.map(col => {
          if (col.id !== change.columnId) return col;
          const next: { -readonly [Key in keyof BaseGridColumn]: BaseGridColumn[Key] } = {
            ...col,
            options: change.options,
          };
          if (change.unclaimableOptionIds) next.unclaimableOptionIds = change.unclaimableOptionIds;
          else delete next.unclaimableOptionIds;
          return next;
        });
      allColumnsRef.value = applyOpts(allColumnsRef.value);
      columnsRef.value = applyOpts(columnsRef.value);
      hiddenColumnsRef.value = applyOpts(hiddenColumnsRef.value);
    } else if (change.kind === 'changeType') {
      const applyType = (list: readonly BaseGridColumn[]) =>
        list.map(col =>
          col.id === change.columnId
            ? { ...col, type: change.type, taskRole: change.taskRole, targetTableId: change.targetTableId }
            : col
        );
      allColumnsRef.value = applyType(allColumnsRef.value);
      columnsRef.value = applyType(columnsRef.value);
      hiddenColumnsRef.value = applyType(hiddenColumnsRef.value);
    } else if (change.kind === 'display') {
      const applyDisplay = (list: readonly BaseGridColumn[]) =>
        list.map(col =>
          col.id === change.columnId ? { ...col, choiceDisplay: change.choiceDisplay } : col
        );
      allColumnsRef.value = applyDisplay(allColumnsRef.value);
      columnsRef.value = applyDisplay(columnsRef.value);
      hiddenColumnsRef.value = applyDisplay(hiddenColumnsRef.value);
    } else if (change.kind === 'format') {
      const applyFormat = (list: readonly BaseGridColumn[]) =>
        list.map(col =>
          col.id === change.columnId
            ? {
                ...col,
                settings: change.settings,
              }
            : col
        );
      allColumnsRef.value = applyFormat(allColumnsRef.value);
      columnsRef.value = applyFormat(columnsRef.value);
      hiddenColumnsRef.value = applyFormat(hiddenColumnsRef.value);
    }
  },
});

const allTypesPreset = isAllTypesPreset
  ? createAllTypesDevPreset({
      rows: Number(params.get('rows') ?? 200),
      delayMs: Number(params.get('delayMs') ?? 0),
      boardFiveLanes: viewMode === 'board',
    })
  : null;

const r8Enhanced = allTypesPreset
  ? enhanceDevPresetForR8({
      baseTable: allTypesPreset.table,
      baseColumns: allTypesPreset.columns,
      totalRows: Number(params.get('rows') ?? 200),
      flags: r8Flags,
      onColumnsChanged: next => {
        allColumnsRef.value = next;
        columnsRef.value = next;
      },
    })
  : null;

const initialColumns: BaseGridColumn[] = r8Enhanced
  ? r8Enhanced.columns.map(col => ({
      ...col,
      readonly: readonlyColumnId === col.id ? true : col.readonly,
    }))
  : fixture.columnIds.map((id, index) => {
      if (withStatusColumn && index === 2) {
        return {
          id,
          label: '状态',
          type: 'status',
          width: BASE_GRID_DEFAULT_COLUMN_WIDTH,
          tagId: 'tag_dev',
          options: [
            { id: 'opt_todo', name: '待办', category: 'todo', color: 'gray' },
            { id: 'opt_doing', name: '进行中', category: 'doing', color: 'blue' },
            { id: 'opt_done', name: '已完成', category: 'done', color: 'green' },
          ],
        };
      }
      return {
        id,
        label: index === 0 ? '标题' : index % 2 === 1 ? `数值 ${index}` : `文本 ${index}`,
        type: index > 0 && index % 2 === 1 ? 'number' : 'text',
        width: index === 0 ? 180 : BASE_GRID_DEFAULT_COLUMN_WIDTH,
        settings: { multiline: index > 0 && index % 2 === 0 },
        readonly: readonlyColumnId === id,
        tagId: 'tag_dev',
      };
    });
allColumnsRef.value = initialColumns;
columnsRef.value =
  initialHiddenColIds.size > 0
    ? initialColumns.filter((col, idx) => idx === 0 || !initialHiddenColIds.has(col.id))
    : initialColumns;
hiddenColumnsRef.value =
  initialHiddenColIds.size > 0
    ? initialColumns.filter((col, idx) => idx > 0 && initialHiddenColIds.has(col.id))
    : [];

const initialInvalidReferences: BaseView['invalidReferences'] = withInvalidRefs
  ? [
      { columnId: 'deleted_filter', label: '优先级', usage: 'filter' },
      { columnId: 'deleted_sort', label: '截止日期', usage: 'sort' },
    ]
  : undefined;

// 探针和根组件共享同一个实例，写入、通知和再次读取都观察同一份数据。
window.baseFixture = fixture;

const DevGridApp = defineComponent({
  name: 'BaseGridDevApp',
  setup() {
    const gridRef = shallowRef<BaseGridDevHandle | null>(null);
    const boardRef = shallowRef<BaseBoardExposedHandle | null>(null);
    const galleryRef = shallowRef<BaseGalleryExposedHandle | null>(null);
    const manyFields = params.get('manyFields') === '1';
    const showViewTabs = params.get('viewTabs') === '1';
    const viewTabsHarness = showViewTabs
      ? createDevViewTabsHarness(
          viewMode === 'board' ? 'kanban' : viewMode === 'gallery' ? 'gallery' : 'grid'
        )
      : null;
    const boardGroupColRef = shallowRef<string | null | undefined>(initialGroupColumnId);
    const boardCardColIdsRef = shallowRef<readonly string[] | undefined>(
      resolveDevCardColumnIds({
        isAllTypes: isAllTypesPreset,
        manyFields,
        columns: initialColumns,
        excludeId: 'c2',
        defaultIds: ['c3', 'c6', 'c10'],
      })
    );
    const galleryCoverColRef = shallowRef<string | null | undefined>(undefined);
    const galleryCardColIdsRef = shallowRef<readonly string[] | undefined>(
      resolveDevCardColumnIds({
        isAllTypes: isAllTypesPreset,
        manyFields,
        columns: initialColumns,
        excludeId: 'c12',
        defaultIds: ['c2', 'c3', 'c6'],
      })
    );
    const tableRef = shallowRef<BaseGridTableSource>(
      r8Enhanced
        ? { ...r8Enhanced.table, groupColumnId: initialGroupColumnId }
        : {
            source: fixture.source,
            containerId: fixture.containerId,
            columnIds: fixture.columnIds,
            sorts: [],
            groupColumnId: initialGroupColumnId,
          }
    );
    const groupRef = shallowRef<BaseView['group']>(
      initialGroupColumnId ? { columnId: initialGroupColumnId } : null
    );
    let lastCopiedPayload: GridClipboardPayload | null = null;
    const expandedRowDetailIds: string[] = [];
    const openDetailRowIdRef = shallowRef<string | null>(initialDetailRowId);

    async function devClipboardWriter(payload: GridClipboardPayload): Promise<void> {
      lastCopiedPayload = payload;
      if (typeof navigator !== 'undefined' && navigator.clipboard) {
        try {
          if (
            typeof ClipboardItem !== 'undefined' &&
            typeof navigator.clipboard.write === 'function'
          ) {
            await navigator.clipboard.write([
              new ClipboardItem({
                'text/plain': new Blob([payload.text], { type: 'text/plain' }),
                'text/html': new Blob([payload.html], { type: 'text/html' }),
              }),
            ]);
            return;
          }
          if (typeof navigator.clipboard.writeText === 'function') {
            await navigator.clipboard.writeText(payload.text);
          }
        } catch {
          // 后台无焦点窗口里剪贴板 API 可能被浏览器拒写，仍保留 lastCopiedPayload 供探针核对。
        }
      }
    }

    window.baseGridDev = {
      getVisibleRowRange: () => gridRef.value?.getVisibleRowRange() ?? { first: 0, last: -1 },
      focusActiveCell: () => gridRef.value?.focusActiveCell() ?? false,
      getOpenDetailRowId: () => openDetailRowIdRef.value,
      setOpenDetailRowId: (rowId: string | null) => {
        openDetailRowIdRef.value = rowId;
      },
      isVisibleRangeLoaded: () => gridRef.value?.isVisibleRangeLoaded() ?? false,
      getScrollMetrics: () =>
        gridRef.value?.getScrollMetrics() ?? {
          rowCount: 0,
          rowHeight: rowHeightRef.value,
          viewportHeight: 0,
          logicalScrollTop: 0,
          logicalMaxScrollTop: 0,
          physicalScrollTop: 0,
          physicalMaxScrollTop: 0,
          isScaled: false,
        },
      getHorizontalMetrics: () =>
        gridRef.value?.getHorizontalMetrics() ?? {
          totalContentWidth: 0,
          maxScrollLeft: 0,
          scrollLeft: 0,
          hasLeftClip: false,
          hasRightClip: false,
        },
      getMountedColumnCount: () => gridRef.value?.getMountedColumnCount() ?? 0,
      getColumns: () => columnsRef.value,
      getHiddenColumnIds: () => hiddenColumnsRef.value.map(col => col.id),
      getActiveRowIndex: () => gridRef.value?.getActiveRowIndex() ?? 0,
      getSelectionState: () =>
        gridRef.value?.getSelectionState() ?? { active: null, anchor: null, focus: null },
      getSelectionBounds: () => gridRef.value?.getSelectionBounds() ?? null,
      getEditSession: () => gridRef.value?.getEditSession() ?? null,
      resolveConflictUseMine: () =>
        gridRef.value?.resolveConflictUseMine() ?? Promise.resolve(false),
      resolveConflictUseLatest: () => gridRef.value?.resolveConflictUseLatest() ?? false,
      getCopyState: () =>
        gridRef.value?.getCopyState() ?? {
          active: false,
          loadedRows: 0,
          totalRows: 0,
          errorMessage: null,
        },
      getLastCopiedPayload: () => lastCopiedPayload,
      copySelection: () => gridRef.value?.copySelection() ?? Promise.resolve(null),
      cancelCopy: () => gridRef.value?.cancelCopy(),
      getPasteState: () =>
        gridRef.value?.getPasteState() ?? {
          busy: false,
          summaryMessage: null,
          issues: [],
        },
      pasteClipboardData: input =>
        gridRef.value?.pasteClipboardData(input) ?? Promise.resolve(false),
      clearSelection: () => gridRef.value?.clearSelection() ?? Promise.resolve(false),
      cutSelection: () => gridRef.value?.cutSelection() ?? Promise.resolve(false),
      fillToCell: (targetRowIndex, targetColumnIndex) =>
        gridRef.value?.fillToCell(targetRowIndex, targetColumnIndex) ?? Promise.resolve(false),
      clearPasteIssues: () => gridRef.value?.clearPasteIssues(),
      getStructureNotice: () => gridRef.value?.getStructureNotice() ?? null,
      clearStructureNotice: () => gridRef.value?.clearStructureNotice(),
      resizeColumn: (columnId, width) =>
        gridRef.value?.resizeColumn(columnId, width) ?? Promise.resolve(false),
      autoFitColumnWidth: columnId =>
        gridRef.value?.autoFitColumnWidth(columnId) ?? Promise.resolve(false),
      reorderColumns: (draggedColumnId, targetColumnId, placement) =>
        gridRef.value?.reorderColumns(draggedColumnId, targetColumnId, placement) ??
        Promise.resolve(false),
      hideColumn: columnId => gridRef.value?.hideColumn(columnId) ?? Promise.resolve(false),
      restoreHiddenColumn: columnId =>
        gridRef.value?.restoreHiddenColumn(columnId) ?? Promise.resolve(false),
      openColumnMenu: (columnId, anchorEl) =>
        gridRef.value?.openColumnMenu(columnId, anchorEl) ?? false,
      openEditDialog: column => gridRef.value?.openEditDialog(column),
      undoLastColumnChange: () =>
        gridRef.value?.undoLastColumnChange() ?? Promise.resolve(false),
      getColumnDialog: () => gridRef.value?.getColumnDialog() ?? null,
      getPendingColumnUndo: () => gridRef.value?.getPendingColumnUndo() ?? null,
      insertRowBelowActive: () => gridRef.value?.insertRowBelowActive() ?? Promise.resolve(null),
      deleteSelectedRows: () => gridRef.value?.deleteSelectedRows() ?? Promise.resolve(0),
      getPendingRowRestore: () => gridRef.value?.getPendingRowRestore() ?? null,
      restoreLastDeletedRows: () => gridRef.value?.restoreLastDeletedRows() ?? Promise.resolve(0),
      reorderRowsByIndices: (draggedRowIndex, targetRowIndex, placement) =>
        gridRef.value?.reorderRowsByIndices(draggedRowIndex, targetRowIndex, placement) ??
        Promise.resolve(false),
      setQuery: next => {
        tableRef.value = {
          ...tableRef.value,
          filter: next.filter,
          sorts: next.sorts ?? [],
        };
      },
      getRequestCount: () => gridRef.value?.getRequestCount() ?? 0,
      getCacheStats: () =>
        gridRef.value?.getCacheStats() ?? {
          cachedBlocks: 0,
          cachedCells: 0,
          viewportRequests: 0,
          prefetchRequests: 0,
          totalRequests: 0,
          mergedHits: 0,
          droppedStaleResponses: 0,
          evictedBlocks: 0,
        },
      scrollToFraction: fraction => gridRef.value?.scrollToFraction(fraction),
      scrollToRow: rowIndex => gridRef.value?.scrollToRow(rowIndex),
      scrollToHorizontalFraction: fraction => gridRef.value?.scrollToHorizontalFraction(fraction),
      stepRow: action => gridRef.value?.stepRow(action) ?? -1,
      writeCellValue: (rowIndex, columnId, value) =>
        gridRef.value?.writeCellValue(rowIndex, columnId, value) ?? Promise.resolve(false),
      getExpandedRowDetailIds: () => [...expandedRowDetailIds],
      getFindState: () =>
        gridRef.value?.getFindState() ?? {
          open: false,
          query: '',
          loading: false,
          matchCount: 0,
          hasMore: false,
          activeIndex: -1,
          activeFlatRowIndex: null,
          unavailable: false,
        },
      getUndoState: () =>
        gridRef.value?.getUndoState() ?? { canUndo: false, canRedo: false, busy: false },
      undo: () =>
        gridRef.value?.undo() ??
        Promise.resolve({ performed: false, appliedCount: 0, skippedCount: 0, notice: null }),
      redo: () =>
        gridRef.value?.redo() ??
        Promise.resolve({ performed: false, appliedCount: 0, skippedCount: 0, notice: null }),
      openFind: () => gridRef.value?.openFind(),
      setFindQuery: text => gridRef.value?.setFindQuery(text),
      nextFindMatch: () => gridRef.value?.nextFindMatch(),
      prevFindMatch: () => gridRef.value?.prevFindMatch(),
      closeFind: () => gridRef.value?.closeFind(),
      toggleGroupCollapsed: keyId => gridRef.value?.toggleGroupCollapsed(keyId),
      getGroups: () => gridRef.value?.getGroups() ?? [],
      openGenerationCreateDialog: (col, kind) =>
        gridRef.value?.openGenerationCreateDialog?.(col, kind),
      openGenerationRunDialog: col => gridRef.value?.openGenerationRunDialog?.(col),
      regenerateCell: (colId, rowId) =>
        gridRef.value?.regenerateCell?.(colId, rowId) ?? Promise.resolve(false),
      settleGenerationInFlight: (count, opts) =>
        r8Enhanced?.settleGenerationInFlight?.(count, opts) ?? 0,
    };

    const emptyFindState = {
      open: false,
      query: '',
      loading: false,
      matchCount: 0,
      hasMore: false,
      activeIndex: -1,
      activeFlatRowIndex: null,
      unavailable: false,
    };

    window.baseBoardDev = {
      scrollLaneToCard: (laneKeyId, cardIndex) =>
        boardRef.value?.scrollLaneToCard(laneKeyId, cardIndex),
      scrollLaneToFraction: (laneKeyId, fraction) =>
        boardRef.value?.scrollLaneToFraction(laneKeyId, fraction),
      isAllVisibleLanesLoaded: () => boardRef.value?.isAllVisibleLanesLoaded() ?? false,
      getLaneMetrics: () => boardRef.value?.getLaneMetrics() ?? [],
      getLanes: () => boardRef.value?.getLanes() ?? [],
      getVisibleRowGroups: () => boardRef.value?.getVisibleRowGroups(),
      startSyntheticDrag: (laneKeyId, cardIndex, targetLaneKeyId) =>
        boardRef.value?.startSyntheticDrag(laneKeyId, cardIndex, targetLaneKeyId) ?? false,
      cancelSyntheticDrag: () => boardRef.value?.cancelSyntheticDrag(),
      getFindState: () => boardRef.value?.getFindState() ?? emptyFindState,
      openFind: () => boardRef.value?.openFind(),
      closeFind: () => boardRef.value?.closeFind(),
      setFindQuery: text => boardRef.value?.setFindQuery(text),
      nextFindMatch: () => boardRef.value?.nextFindMatch(),
      prevFindMatch: () => boardRef.value?.prevFindMatch(),
      focusContent: () => boardRef.value?.focusContent(),
      getUndoState: () =>
        boardRef.value?.getUndoState() ?? { canUndo: false, canRedo: false, busy: false },
      undo: () =>
        boardRef.value?.undo() ??
        Promise.resolve({ performed: false, appliedCount: 0, skippedCount: 0, notice: null }),
      redo: () =>
        boardRef.value?.redo() ??
        Promise.resolve({ performed: false, appliedCount: 0, skippedCount: 0, notice: null }),
    };

    window.baseGalleryDev = {
      scrollToRow: rowIndex => galleryRef.value?.scrollToRow(rowIndex),
      scrollToFraction: fraction => galleryRef.value?.scrollToFraction(fraction),
      isVisibleRangeLoaded: () => galleryRef.value?.isVisibleRangeLoaded() ?? false,
      getScrollMetrics: () =>
        galleryRef.value?.getScrollMetrics() ?? {
          totalRows: 0,
          columnsPerRow: 1,
          totalGridRows: 0,
          visibleFirstRow: 0,
          visibleLastRow: -1,
          mountedCards: 0,
          isScaled: false,
        },
      getFindState: () => galleryRef.value?.getFindState() ?? emptyFindState,
      getVisibleRowGroups: () => galleryRef.value?.getVisibleRowGroups(),
      openFind: () => galleryRef.value?.openFind(),
      closeFind: () => galleryRef.value?.closeFind(),
      setFindQuery: text => galleryRef.value?.setFindQuery(text),
      nextFindMatch: () => galleryRef.value?.nextFindMatch(),
      prevFindMatch: () => galleryRef.value?.prevFindMatch(),
      focusContent: () => galleryRef.value?.focusContent(),
      getUndoState: () =>
        galleryRef.value?.getUndoState() ?? { canUndo: false, canRedo: false, busy: false },
      undo: () =>
        galleryRef.value?.undo() ??
        Promise.resolve({ performed: false, appliedCount: 0, skippedCount: 0, notice: null }),
      redo: () =>
        galleryRef.value?.redo() ??
        Promise.resolve({ performed: false, appliedCount: 0, skippedCount: 0, notice: null }),
    };

    const handleOpenDetail = (rowId: string) => {
      expandedRowDetailIds.push(rowId);
      openDetailRowIdRef.value = rowId;
    };

    const createColOpenRef = shallowRef(false);
    const createColAnchorRef = shallowRef<HTMLElement | null>(null);
    const createColPlacementRef = shallowRef<BaseGridNewColumnPlacement | null>(null);
    const createColBusyRef = shallowRef(false);
    const createColErrorRef = shallowRef<string | null>(null);
    const toolbarRef = shallowRef<InstanceType<typeof BaseGridViewToolbar> | null>(null);

    const handleCreateColumnSubmit = async (payload: BaseGridNewColumnSubmitPayload) => {
      const ops = tableRef.value.source.columnOperations;
      if (!ops || createColBusyRef.value) return;
      createColBusyRef.value = true;
      createColErrorRef.value = null;
      try {
        const layout = tableRef.value.source.layoutTarget ?? {
          viewId: null,
          expectedLayoutRevision: 1,
        };
        const placement =
          payload.placement ??
          (createColPlacementRef.value
            ? {
                anchorColumnId: createColPlacementRef.value.anchorColumnId,
                side: createColPlacementRef.value.side,
              }
            : undefined);
        const receipt = await ops.apply({
          kind: 'create',
          containerId: tableRef.value.containerId,
          ...layout,
          name: payload.name,
          type: payload.type,
          ...(payload.options ? { options: payload.options } : {}),
          ...(payload.settings ? { settings: payload.settings } : {}),
          ...(payload.targetTableId ? { targetTableId: payload.targetTableId } : {}),
          ...(placement ? { placement } : {}),
          ...(payload.allowSimilar ? { allowSimilar: true } : {}),
        });
        if (!receipt.ok) {
          createColErrorRef.value = receipt.message;
          return;
        }
        if (receipt.result.columnId) {
          recordTableUndoStep(tableRef.value.containerId, {
            kind: 'columnCreate',
            columns: [{ columnId: receipt.result.columnId, columnLabel: payload.name }],
          });
        }
        createColOpenRef.value = false;
        createColAnchorRef.value = null;
        createColPlacementRef.value = null;
      } finally {
        createColBusyRef.value = false;
      }
    };

    const gridNode = () =>
      h(BaseGrid, {
        ref: gridRef,
        table: tableRef.value,
        columns: columnsRef.value,
        hiddenColumns: hiddenColumnsRef.value,
        titleColumnId: titleColumnIdRef.value,
        frozenColumnCount: frozenColumnCountRef.value,
        insertIndicator:
          createColOpenRef.value && createColPlacementRef.value
            ? {
                columnId: createColPlacementRef.value.anchorColumnId,
                side: createColPlacementRef.value.side,
              }
            : null,
        addColumnActive: createColOpenRef.value && !createColPlacementRef.value,
        activeDetailRowId: openDetailRowIdRef.value,
        groupColumnId: groupRef.value?.columnId,
        groupDateUnit: groupRef.value?.dateUnit,
        invalidReferences: initialInvalidReferences,
        rowHeight: rowHeightRef.value,
        prefetchEnabled,
        clipboardWriter: devClipboardWriter,
        emptyText: baseText('base.document.empty').fallback,
        showAddRow: Boolean(tableRef.value.source.operations?.addRow),
        showAddColumn: Boolean(tableRef.value.source.columnOperations),
        externalBatchBar: showToolbar,
        recoverableGenerationBatches: r8Enhanced?.recoverableBatches?.value,
        onOpenRowDetail: handleOpenDetail,
        'onUpdate:frozenColumnCount': (nextCount: number) => {
          frozenColumnCountRef.value = nextCount;
        },
        'onUpdate:order': (nextOrder: BaseViewOrder) => {
          tableRef.value = { ...tableRef.value, sorts: nextOrder.sorts };
        },
        'onUpdate:group': (nextGroup: BaseView['group']) => {
          groupRef.value = nextGroup;
          tableRef.value = {
            ...tableRef.value,
            groupColumnId: nextGroup?.columnId,
            groupDateUnit: nextGroup?.dateUnit,
          };
        },
        onFilterByColumn: (columnId: string) => {
          toolbarRef.value?.openFilterForColumn(columnId);
        },
        onAddRow: () => {
          void gridRef.value?.insertRowBelowActive();
        },
        onAddColumn: (request: BaseGridAddColumnRequest) => {
          if (r8Flags.withAi && !request.placement) {
            const first = columnsRef.value[0];
            if (first) gridRef.value?.openGenerationCreateDialog?.(first, 'text');
            return;
          }
          createColErrorRef.value = null;
          createColAnchorRef.value = request.anchorEl;
          createColPlacementRef.value = request.placement ?? null;
          createColOpenRef.value = true;
        },
      });

    const primaryViewNode = () => {
      const effectiveMode = viewTabsHarness
        ? viewTabsHarness.activeViewType() === 'kanban'
          ? 'board'
          : viewTabsHarness.activeViewType()
        : viewMode;
      if (effectiveMode === 'board') {
        return h(BaseBoardView, {
          ref: boardRef,
          table: tableRef.value,
          columns: allColumnsRef.value,
          titleColumnId: titleColumnIdRef.value,
          groupColumnId: boardGroupColRef.value,
          cardColumnIds: boardCardColIdsRef.value,
          prefetchEnabled,
          onOpenRowDetail: handleOpenDetail,
          'onUpdate:groupColumnId': (columnId: string) => {
            boardGroupColRef.value = columnId;
          },
          'onUpdate:cardColumnIds': (columnIds: readonly string[]) => {
            boardCardColIdsRef.value = columnIds;
          },
        });
      }
      if (effectiveMode === 'gallery') {
        return h(BaseGalleryView, {
          ref: galleryRef,
          table: tableRef.value,
          columns: allColumnsRef.value,
          titleColumnId: titleColumnIdRef.value,
          coverColumnId: galleryCoverColRef.value,
          cardColumnIds: galleryCardColIdsRef.value,
          prefetchEnabled,
          onOpenRowDetail: handleOpenDetail,
          'onUpdate:coverColumnId': (columnId: string | null) => {
            galleryCoverColRef.value = columnId;
          },
          'onUpdate:cardColumnIds': (columnIds: readonly string[]) => {
            galleryCardColIdsRef.value = columnIds;
          },
        });
      }
      return gridNode();
    };

    const splitBodyNode = () => {
      if (!openDetailRowIdRef.value) {
        return h(
          'div',
          { style: { flex: '1 1 0', minHeight: '0', minWidth: '0', display: 'flex' } },
          [primaryViewNode()]
        );
      }
      return h(
        'div',
        {
          style: {
            flex: '1 1 0',
            minHeight: '0',
            minWidth: '0',
            display: 'flex',
            overflow: 'hidden',
          },
        },
        [
          h('div', { style: { flex: '1 1 0', minWidth: '0', minHeight: '0', display: 'flex' } }, [
            primaryViewNode(),
          ]),
          h(BaseRecordDetailPanel, {
            table: tableRef.value,
            tableRows: readRowsByQuery(tableRef.value.source),
            rowId: openDetailRowIdRef.value,
            columns: columnsRef.value,
            hiddenColumns: hiddenColumnsRef.value,
            titleColumnId: titleColumnIdRef.value,
            restoreFocus: () => {
              gridRef.value?.focusActiveCell();
            },
            onClose: () => {
              openDetailRowIdRef.value = null;
            },
            onSelectRow: (nextRowId: string) => {
              openDetailRowIdRef.value = nextRowId;
            },
          }),
        ]
      );
    };

    return () => {
      if (!showToolbar && !showViewTabs && !openDetailRowIdRef.value && !createColOpenRef.value) {
        return primaryViewNode();
      }
      const activeType = viewTabsHarness
        ? viewTabsHarness.activeViewType()
        : viewMode === 'board'
          ? 'kanban'
          : viewMode === 'gallery'
            ? 'gallery'
            : 'grid';
      const activeFindHandle =
        activeType === 'kanban'
          ? boardRef.value
          : activeType === 'gallery'
            ? galleryRef.value
            : gridRef.value;

      // 套用产品文档容器的类，页签、工具条与网格才能读到统一的 chrome 内缩变量。
      return h(
        'div',
        {
          class: 'base-document',
          style: { display: 'flex', flexDirection: 'column', height: '100%', width: '100%', minHeight: '0' },
        },
        [
          ...(viewTabsHarness ? [viewTabsHarness.renderTabs()] : []),
          ...(showToolbar
            ? [
                h(BaseGridViewToolbar, {
                  ref: toolbarRef,
                  showAddRecord: Boolean(tableRef.value.source.operations?.addRow),
                  onAddRecord: () => {
                    void tableRef.value.source.operations?.addRow({
                      containerId: tableRef.value.containerId,
                      afterRowId: null,
                    });
                  },
                  columns: [...columnsRef.value, ...hiddenColumnsRef.value],
                  visibleColumnIds: activeType === 'grid' ? columnsRef.value.map(c => c.id) : undefined,
                  filter: tableRef.value.filter,
                  sorts: tableRef.value.sorts ?? [],
                  group: groupRef.value,
                  showGroup: activeType === 'grid',
                  ...(activeType === 'grid' ? { rowHeight: rowHeightRef.value } : {}),
                  containerId: tableRef.value.containerId,
                  searchRelationTargets: tableRef.value.searchRelationTargets,
                  listAssigneeCandidates: tableRef.value.listAssigneeCandidates,
                  undoState: activeFindHandle?.getUndoState(),
                  findState: activeFindHandle?.getFindState(),
                  batchSelection:
                    activeType === 'grid'
                      ? (gridRef.value?.getBatchSelectionState?.() ?? null)
                      : null,
                  onUndo: () => {
                    void activeFindHandle?.undo();
                  },
                  onRedo: () => {
                    void activeFindHandle?.redo();
                  },
                  'onBatch:edit': () => gridRef.value?.openBatchEditDialog?.(),
                  'onBatch:copy': () => {
                    void gridRef.value?.batchCopyCheckedRows?.();
                  },
                  'onBatch:delete': () => {
                    void gridRef.value?.batchDeleteCheckedRows?.();
                  },
                  'onBatch:clear': () => gridRef.value?.clearCheckedRows?.(),
                  'onUpdate:visibleColumns': (visibleColumns: BaseView['visibleColumns']) => {
                    const next = applyDevVisibleColumns(allColumnsRef.value, visibleColumns);
                    columnsRef.value = next.visible;
                    hiddenColumnsRef.value = next.hidden;
                  },
                  'onUpdate:filter': (nextFilter: BaseFilter) => {
                    tableRef.value = { ...tableRef.value, filter: nextFilter };
                  },
                  'onUpdate:order': (nextOrder: BaseViewOrder) => {
                    tableRef.value = { ...tableRef.value, sorts: nextOrder.sorts };
                  },
                  'onUpdate:group': (nextGroup: BaseView['group']) => {
                    groupRef.value = nextGroup;
                    tableRef.value = {
                      ...tableRef.value,
                      groupColumnId: nextGroup?.columnId,
                      groupDateUnit: nextGroup?.dateUnit,
                    };
                  },
                  'onUpdate:rowHeight': (nextHeight: BaseGridRowHeight) => {
                    rowHeightRef.value = nextHeight;
                  },
                  'onFind:open': () => activeFindHandle?.openFind(),
                  'onFind:close': () => activeFindHandle?.closeFind(),
                  'onFind:query': (text: string) => activeFindHandle?.setFindQuery(text),
                  'onFind:next': () => activeFindHandle?.nextFindMatch(),
                  'onFind:prev': () => activeFindHandle?.prevFindMatch(),
                }),
              ]
            : []),
          splitBodyNode(),
          h(BaseGridNewColumnPopover, {
            visible: createColOpenRef.value,
            anchorEl: createColAnchorRef.value,
            placement: createColPlacementRef.value,
            busy: createColBusyRef.value,
            error: createColErrorRef.value,
            relationTables: [{ id: tableRef.value.containerId, name: '当前开发表' }],
            defaultTargetTableId: tableRef.value.containerId,
            onClose: () => {
              createColOpenRef.value = false;
              createColAnchorRef.value = null;
              createColPlacementRef.value = null;
            },
            onSubmit: (payload: BaseGridNewColumnSubmitPayload) => {
              void handleCreateColumnSubmit(payload);
            },
          }),
        ]
      );
    };
  },
});

const rawPaneWidth = Number(params.get('paneWidth') ?? 0);
const constrainedPaneWidth =
  Number.isFinite(rawPaneWidth) && rawPaneWidth >= 320 ? Math.round(rawPaneWidth) : null;
const innerRootComponent = isProjectManagementView
  ? createDevProjectManagementApp({
      rows: Number(params.get('rows') ?? 10000),
      delayMs: Number(params.get('delayMs') ?? 0),
    })
  : DevGridApp;
const rootComponent = constrainedPaneWidth
  ? defineComponent({
      name: 'DevConstrainedPaneShell',
      render: () =>
        h(
          'div',
          {
            style: {
              display: 'flex',
              width: '100%',
              height: '100%',
              minHeight: '0',
              backgroundColor: 'var(--color-bg-subtle)',
            },
          },
          [
            h(
              'div',
              {
                'data-dev-pane-width': String(constrainedPaneWidth),
                style: {
                  flex: `0 0 ${constrainedPaneWidth}px`,
                  width: `${constrainedPaneWidth}px`,
                  minWidth: '0',
                  height: '100%',
                  display: 'flex',
                  borderRight: '1px solid var(--color-border-light)',
                  backgroundColor: 'var(--color-bg-default)',
                },
              },
              [h(innerRootComponent)]
            ),
          ]
        ),
    })
  : innerRootComponent;
// 独立页不走插件激活流程，给宿主本地化运行时单独提供状态和表格文案。
const app = createApp(rootComponent).use(createPinia());
registerMessageCatalogs(baseMessages);
app.provide(SHARED_COMPONENT_LOCALIZATION_PORT_KEY, { message: useLocalization().message });
app.mount('#app');

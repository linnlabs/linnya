import type { JsonValue } from '@app/schemas';
import type { BaseSort, BaseView } from '@plugin/base/shared';
import { createApp, defineComponent, h, shallowRef } from 'vue';
import '@linnya/renderer-ui/tokens.css';
import '@linnya/renderer-ui/styles.css';
import {
  BASE_GRID_DEFAULT_COLUMN_WIDTH,
  BaseGrid,
  type BaseGridColumn,
  type BaseGridRowHeight,
  type BaseGridScrollMetrics,
  type BaseGridTableSource,
  type BaseGridVisibleRowRange,
  type GridClipboardPayload,
  type GridCopyState,
  type GridDropPlacement,
  type GridEditSession,
  type GridNormalizedBounds,
  type GridPasteAndFillState,
  type GridSelectionState,
  type HorizontalScrollMetrics,
  type RowKeyboardStepAction,
  type RowWindowCacheStats,
} from '../features/grid';
import '../features/grid/styles/baseGrid.css';
import { baseText } from '../features/localization/messages';
import { applyDevVisibleColumns, createDevGridFixture } from './devGridAdapter';

interface BaseGridDevHandle {
  getVisibleRowRange(): BaseGridVisibleRowRange;
  isVisibleRangeLoaded(): boolean;
  getScrollMetrics(): BaseGridScrollMetrics;
  getHorizontalMetrics(): HorizontalScrollMetrics;
  getMountedColumnCount(): number;
  getColumns(): readonly BaseGridColumn[];
  getHiddenColumnIds(): readonly string[];
  getActiveRowIndex(): number;
  getSelectionState(): GridSelectionState;
  getSelectionBounds(): GridNormalizedBounds | null;
  getEditSession(): GridEditSession | null;
  resolveConflictUseMine(): Promise<boolean>;
  resolveConflictUseLatest(): boolean;
  getCopyState(): GridCopyState;
  getLastCopiedPayload(): GridClipboardPayload | null;
  copySelection(): Promise<GridClipboardPayload | null>;
  cancelCopy(): void;
  getPasteState(): GridPasteAndFillState;
  pasteClipboardData(input: { readonly html?: string; readonly text?: string }): Promise<boolean>;
  fillToCell(targetRowIndex: number, targetColumnIndex: number): Promise<boolean>;
  clearPasteIssues(): void;
  getStructureNotice(): string | null;
  clearStructureNotice(): void;
  resizeColumn(columnId: string, width: number): Promise<boolean>;
  autoFitColumnWidth(columnId: string): Promise<boolean>;
  reorderColumns(
    draggedColumnId: string,
    targetColumnId: string,
    placement: GridDropPlacement
  ): Promise<boolean>;
  hideColumn(columnId: string): Promise<boolean>;
  restoreHiddenColumn(columnId: string): Promise<boolean>;
  insertRowBelowActive(): Promise<string | null>;
  deleteSelectedRows(): Promise<number>;
  reorderRowsByIndices(
    draggedRowIndex: number,
    targetRowIndex: number,
    placement: GridDropPlacement
  ): Promise<boolean>;
  setQuery(next: {
    readonly filter?: BaseView['filter'];
    readonly sorts?: readonly BaseSort[];
  }): void;
  getRequestCount(): number;
  getCacheStats(): RowWindowCacheStats;
  scrollToFraction(fraction: number): void;
  scrollToRow(rowIndex: number): void;
  scrollToHorizontalFraction(fraction: number): void;
  stepRow(action: RowKeyboardStepAction): number;
  writeCellValue(rowIndex: number, columnId: string, value: JsonValue): Promise<boolean>;
}

declare global {
  interface Window {
    baseFixture: ReturnType<typeof createDevGridFixture>;
    baseGridDev?: BaseGridDevHandle;
  }
}

function parseRowHeight(raw: string | null): BaseGridRowHeight {
  const parsed = Number(raw);
  if (parsed === 56 || parsed === 88) return parsed;
  return 36;
}

function parseTheme(raw: string | null): 'light' | 'dark' | 'moon-blue' {
  if (raw === 'dark' || raw === 'moon-blue') return raw;
  return 'light';
}

const params = new URLSearchParams(location.search);
document.documentElement.dataset.linnyaUiTheme = parseTheme(params.get('theme'));

const rowHeight = parseRowHeight(params.get('rowHeight'));
const prefetchEnabled = params.get('prefetch') !== '0';
const readonlyColumnId = params.get('readonlyCol');

const allColumnsRef = shallowRef<readonly BaseGridColumn[]>([]);
const columnsRef = shallowRef<readonly BaseGridColumn[]>([]);
const hiddenColumnsRef = shallowRef<readonly BaseGridColumn[]>([]);

const fixture = createDevGridFixture({
  rows: Number(params.get('rows') ?? 100000),
  columns: Number(params.get('columns') ?? 12),
  delayMs: Number(params.get('delayMs') ?? 0),
  onSaveViewColumns: visibleColumns => {
    const next = applyDevVisibleColumns(allColumnsRef.value, visibleColumns);
    columnsRef.value = next.visible;
    hiddenColumnsRef.value = next.hidden;
  },
});

const initialColumns: BaseGridColumn[] = fixture.columnIds.map((id, index) => ({
  id,
  label: index === 0 ? '标题' : index % 2 === 1 ? `数值 ${index}` : `文本 ${index}`,
  type: index > 0 && index % 2 === 1 ? 'number' : 'text',
  width: index === 0 ? 180 : BASE_GRID_DEFAULT_COLUMN_WIDTH,
  multiline: index > 0 && index % 2 === 0,
  readonly: readonlyColumnId === id,
}));
allColumnsRef.value = initialColumns;
columnsRef.value = initialColumns;

// 探针和根组件共享同一个实例，写入、通知和再次读取都观察同一份数据。
window.baseFixture = fixture;

const DevGridApp = defineComponent({
  name: 'BaseGridDevApp',
  setup() {
    const gridRef = shallowRef<BaseGridDevHandle | null>(null);
    const tableRef = shallowRef<BaseGridTableSource>({
      source: fixture.source,
      containerId: fixture.containerId,
      columnIds: fixture.columnIds,
      sorts: [],
    });
    let lastCopiedPayload: GridClipboardPayload | null = null;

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
      isVisibleRangeLoaded: () => gridRef.value?.isVisibleRangeLoaded() ?? false,
      getScrollMetrics: () =>
        gridRef.value?.getScrollMetrics() ?? {
          rowCount: 0,
          rowHeight,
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
          renderedRowWidth: 0,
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
      insertRowBelowActive: () => gridRef.value?.insertRowBelowActive() ?? Promise.resolve(null),
      deleteSelectedRows: () => gridRef.value?.deleteSelectedRows() ?? Promise.resolve(0),
      reorderRowsByIndices: (draggedRowIndex, targetRowIndex, placement) =>
        gridRef.value?.reorderRowsByIndices(draggedRowIndex, targetRowIndex, placement) ??
        Promise.resolve(false),
      setQuery: next => {
        tableRef.value = {
          source: fixture.source,
          containerId: fixture.containerId,
          columnIds: fixture.columnIds,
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
    };

    return () =>
      h(BaseGrid, {
        ref: gridRef,
        table: tableRef.value,
        columns: columnsRef.value,
        hiddenColumns: hiddenColumnsRef.value,
        rowHeight,
        prefetchEnabled,
        clipboardWriter: devClipboardWriter,
        emptyText: baseText('base.document.empty').fallback,
      });
  },
});

createApp(DevGridApp).mount('#app');

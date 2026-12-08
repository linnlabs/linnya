import type { JsonValue } from '@app/schemas';
import type { BaseSort, BaseView } from '@plugin/base/shared';
import type {
  BaseGridColumn,
  BaseGridScrollMetrics,
  BaseGridVisibleRowRange,
  GridActiveColumnDialog,
  GridClipboardPayload,
  GridColumnPendingUndo,
  GridCopyState,
  GridDropPlacement,
  GridEditSession,
  GridFindToolbarState,
  GridGroupSection,
  GridNormalizedBounds,
  GridPasteAndFillState,
  GridPendingRowRestore,
  GridSelectionState,
  GridUndoToolbarState,
  HorizontalScrollMetrics,
  RowKeyboardStepAction,
  RowWindowCacheStats,
  TableUndoRunResult,
} from '../features/grid';

export interface BaseGridDevHandle {
  getVisibleRowRange(): BaseGridVisibleRowRange;
  focusActiveCell(): boolean;
  getOpenDetailRowId(): string | null;
  setOpenDetailRowId(rowId: string | null): void;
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
  clearSelection(): Promise<boolean>;
  cutSelection(): Promise<boolean>;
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
  openColumnMenu(columnId: string, anchorEl: HTMLElement): boolean;
  openHiddenColumnsMenu(anchorEl: HTMLElement): boolean;
  openRenameDialog(column: BaseGridColumn): void;
  openOptionsDialog(column: BaseGridColumn): void;
  openChangeTypeDialog(column: BaseGridColumn): void;
  openRemoveDialog(column: BaseGridColumn): void;
  undoLastColumnChange(): Promise<boolean>;
  getColumnDialog(): GridActiveColumnDialog | null;
  getPendingColumnUndo(): GridColumnPendingUndo | null;
  insertRowBelowActive(): Promise<string | null>;
  deleteSelectedRows(): Promise<number>;
  getPendingRowRestore(): GridPendingRowRestore | null;
  restoreLastDeletedRows(): Promise<number>;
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
  getExpandedRowDetailIds(): readonly string[];
  getFindState(): GridFindToolbarState;
  openFind(): void;
  setFindQuery(text: string): void;
  nextFindMatch(): void;
  prevFindMatch(): void;
  closeFind(): void;
  toggleGroupCollapsed(keyId: string): void;
  getGroups(): readonly GridGroupSection[];
  getUndoState(): GridUndoToolbarState;
  undo(): Promise<TableUndoRunResult>;
  redo(): Promise<TableUndoRunResult>;
  getBatchSelectionState?(): {
    readonly count: number;
    readonly canEdit: boolean;
    readonly canDelete: boolean;
    readonly busy: boolean;
  };
  openBatchEditDialog?(): void;
  clearCheckedRows?(): void;
  batchCopyCheckedRows?(): Promise<boolean>;
  batchDeleteCheckedRows?(): Promise<number>;
  openGenerationCreateDialog?(column: BaseGridColumn, kind: 'text' | 'image'): void;
  openGenerationRunDialog?(column: BaseGridColumn): void;
  regenerateCell?(columnId: string, rowId: string): Promise<boolean>;
  settleGenerationInFlight?(
    count?: number,
    opts?: { readonly failCount?: number; readonly batchId?: string }
  ): number;
}

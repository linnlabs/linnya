import type { BaseVisibleRowGroups } from '@plugin/base/shared';
import type {
  BaseGridColumn,
  GridFindToolbarState,
  GridGroupSection,
  GridRecordActionId,
  GridUndoToolbarState,
  TableUndoRunResult,
} from '../../grid';

export type BaseGalleryImageColumn = BaseGridColumn & {
  readonly type: 'image';
};

export interface BaseGalleryScrollMetrics {
  readonly totalRows: number;
  readonly columnsPerRow: number;
  readonly totalGridRows: number;
  readonly visibleFirstRow: number;
  readonly visibleLastRow: number;
  readonly mountedCards: number;
  readonly isScaled: boolean;
}

export interface BaseGalleryExposedHandle {
  scrollToRow(rowIndex: number): void;
  scrollToFraction(fraction: number): void;
  isVisibleRangeLoaded(): boolean;
  getScrollMetrics(): BaseGalleryScrollMetrics;
  getGroups?(): readonly GridGroupSection[];
  toggleGroupCollapsed?(keyId: string): void;
  getVisibleRowGroups(): BaseVisibleRowGroups | undefined;
  getFindState(): GridFindToolbarState;
  openFind(): void;
  closeFind(): void;
  setFindQuery(text: string): void;
  nextFindMatch(): void;
  prevFindMatch(): void;
  focusContent(): void;
  getUndoState(): GridUndoToolbarState;
  undo(): Promise<TableUndoRunResult>;
  redo(): Promise<TableUndoRunResult>;
  runRecordAction?(
    record: { readonly rowId: string; readonly version: number },
    action: GridRecordActionId
  ): Promise<string | null>;
}

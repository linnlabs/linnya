import type { BaseGridColumn } from '../../grid';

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
}

import type { JsonValue } from '@app/schemas';
import type { BaseRowWindowSource, BaseSort, BaseView, BaseWindowRow } from '@plugin/base/shared';
import type { ComputedRef, Ref } from 'vue';
import type { GridCellEditorRegistry } from './cellEditorRegistry';
import type { GridTranslateFn } from './gridMessages';
import type { BaseGridColumn } from './gridTypes';
import type { GridRecordAddress } from '../functions/readGridRange';
import type {
  GridBatchAppendRow,
  GridBatchCellChange,
  GridBatchCellIssue,
  GridPasteLimits,
  GridRectBounds,
} from '../functions/gridPasteAndFill';
import type { GridCellAddress, GridNormalizedBounds } from '../functions/gridSelection';
import type { TableUndoCellEntry, TableUndoRowVersion } from '../functions/tableUndoStack';

/** 粘贴、填充与清空共用的入参和状态；编排在 orchestration/useGridPasteAndFill 及其分块里。 */
export interface GridPendingPasteAppend {
  readonly missingRowCount: number;
  readonly hasSortOrFilter: boolean;
  readonly targetBounds: GridRectBounds;
  readonly existingChanges: readonly GridBatchCellChange[];
  readonly existingBeforeValues: ReadonlyMap<string, JsonValue>;
  readonly appendRows: readonly GridBatchAppendRow[];
  readonly lastExistingRowId: string | null;
  readonly selectAfterSuccess: GridRectBounds;
  readonly busy: boolean;
}

export interface GridPasteAndFillState {
  readonly busy: boolean;
  readonly summaryMessage: string | null;
  readonly issues: readonly GridBatchCellIssue[];
}

export interface GridPasteAndFillOptions {
  readonly source: Ref<BaseRowWindowSource>;
  readonly containerId: Ref<string>;
  readonly filter: Ref<BaseView['filter'] | undefined>;
  readonly sorts: Ref<readonly BaseSort[]>;
  readonly rowCount: Ref<number>;
  readonly resolvedColumns: ComputedRef<readonly BaseGridColumn[]>;
  readonly columnIndexById: ComputedRef<ReadonlyMap<string, number>>;
  readonly editorRegistry: Ref<GridCellEditorRegistry>;
  readonly selectionBounds: ComputedRef<GridNormalizedBounds | null>;
  readonly activeCell: ComputedRef<GridCellAddress | null>;
  readonly locateRow?: (index: number) => GridRecordAddress | undefined;
  readonly getCachedRow: (rowIndex: number) => BaseWindowRow | undefined;
  readonly isRangeLoaded: (first: number, last: number, columnIds?: readonly string[]) => boolean;
  readonly applyConfirmedCellWrite: (
    rowId: string,
    columnId: string,
    value: JsonValue,
    version: number
  ) => boolean;
  readonly selectRangeBounds: (bounds: GridRectBounds) => void;
  readonly revealCell: (rowIndex: number | null, columnIndex: number | null) => void;
  readonly refreshAfterStructuredWrite?: () => void;
  readonly refreshWindow?: () => void;
  readonly onBatchWriteCommitted?: (cells: readonly TableUndoCellEntry[]) => void;
  readonly onPasteAppendCommitted?: (payload: {
    readonly existingCells: readonly TableUndoCellEntry[];
    readonly createdRows: readonly TableUndoRowVersion[];
  }) => void;
  readonly limits?: GridPasteLimits;
  readonly translate?: Ref<GridTranslateFn>;
}

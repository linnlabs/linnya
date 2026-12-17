import type { JsonValue } from '@app/schemas';
import { computed, nextTick, shallowRef, type Ref } from 'vue';
import type { BaseGridTableSource } from '../definitions/gridTypes';
import {
  defaultGridMessageTranslate,
  formatGridMessage,
  type GridTranslateFn,
} from '../definitions/gridMessages';
import {
  BATCH_SET_COLUMN_CHUNK_SIZE,
  BATCH_SET_COLUMN_MAX_ROWS,
  chunkBatchRows,
  formatBatchConflictRowLabel,
  listBatchEditableColumns,
} from '../functions/gridBatchSetValues';
import { DEFAULT_GRID_COPY_LIMITS, type GridCopyLimits } from '../functions/gridClipboard';
import { DEFAULT_MAX_ROW_STRUCTURE_BATCH } from '../functions/gridStructureOps';
import { cloneUndoJsonValue, type TableUndoCellEntry } from '../functions/tableUndoStack';
import { isStructuredColumnType } from '../functions/cellValueParsing';
import { formatGridWriteFailure } from '../functions/writeFailures';
import type { useGridColumnLayout } from './useGridColumnLayout';
import type { useGridCopyController } from './useGridCopyController';
import type { useGridRowSelection } from './useGridRowSelection';
import type { useGridStructureOps } from './useGridStructureOps';
import type { useTableUndoHistory } from './useTableUndoHistory';

export function useGridBatchActions(deps: {
  sourceRef: Ref<BaseGridTableSource['source']>;
  containerIdRef: Ref<string>;
  displayGrouped: Ref<boolean>;
  viewportRef: Ref<HTMLElement | null>;
  rowSelection: ReturnType<typeof useGridRowSelection>;
  columnLayout: Pick<
    ReturnType<typeof useGridColumnLayout>,
    'allColumnIds' | 'resolvedColumns' | 'columnById'
  >;
  titleColumnId: Ref<string | null | undefined>;
  copyController: Pick<ReturnType<typeof useGridCopyController>, 'copyRows'>;
  structureOps: Pick<ReturnType<typeof useGridStructureOps>, 'deleteRowsBySnapshots'>;
  undoHistory: Pick<ReturnType<typeof useTableUndoHistory>, 'recordStep'>;
  applyConfirmedWriteUnified: (
    rowId: string,
    columnId: string,
    value: JsonValue,
    version: number
  ) => void;
  refreshActiveRows: () => void;
  notifyStatisticsDataChanged: () => void;
  copyLimits?: GridCopyLimits;
  translate?: Ref<GridTranslateFn>;
}) {
  const batchActionBusy = shallowRef(false);

  async function batchCopyCheckedRows(): Promise<boolean> {
    if (batchActionBusy.value || !deps.rowSelection.hasSelection.value) return false;
    batchActionBusy.value = true;
    try {
      const maxRows = deps.copyLimits?.maxRows ?? DEFAULT_GRID_COPY_LIMITS.maxRows;
      const rows = await deps.rowSelection.resolveCheckedRows({
        columnIds: deps.columnLayout.allColumnIds.value,
        maxRows,
        limitErrorKey: 'base.grid.batch.copyTooMany',
      });
      if (!rows || rows.length === 0) return false;
      const payload = await deps.copyController.copyRows(
        rows,
        deps.columnLayout.resolvedColumns.value
      );
      return payload !== null;
    } finally {
      batchActionBusy.value = false;
    }
  }

  const batchEditDialogOpen = shallowRef(false);
  const batchEditError = shallowRef<string | null>(null);
  const canBatchEdit = computed(
    () =>
      typeof deps.sourceRef.value.operations?.setColumnValues === 'function' &&
      listBatchEditableColumns(deps.columnLayout.resolvedColumns.value).length > 0
  );

  function openBatchEditDialog(): void {
    if (!canBatchEdit.value || !deps.rowSelection.hasSelection.value) return;
    batchEditError.value = null;
    batchEditDialogOpen.value = true;
  }

  function closeBatchEditDialog(): void {
    if (batchActionBusy.value) return;
    batchEditDialogOpen.value = false;
    batchEditError.value = null;
  }

  async function batchSetCheckedColumnValues(columnId: string, value: JsonValue): Promise<boolean> {
    if (batchActionBusy.value || !deps.rowSelection.hasSelection.value) return false;
    const translate = deps.translate?.value ?? defaultGridMessageTranslate;
    const setColumnValues = deps.sourceRef.value.operations?.setColumnValues;
    if (!setColumnValues) {
      batchEditError.value = formatGridMessage(translate, 'base.grid.batch.editUnavailable');
      return false;
    }
    const targetColumn = deps.columnLayout.columnById.value.get(columnId);
    if (!targetColumn) return false;

    batchActionBusy.value = true;
    batchEditError.value = null;
    try {
      const titleColId = deps.titleColumnId.value ?? undefined;
      const fetchColumnIds =
        titleColId && titleColId !== columnId ? [titleColId, columnId] : [columnId];
      const rows = await deps.rowSelection.resolveCheckedRows({
        columnIds: fetchColumnIds,
        maxRows: BATCH_SET_COLUMN_MAX_ROWS,
        limitErrorKey: 'base.grid.batch.editTooMany',
      });
      if (!rows || rows.length === 0) {
        if (deps.rowSelection.noticeMessage.value) {
          batchEditError.value = deps.rowSelection.noticeMessage.value;
          deps.rowSelection.clearNotice();
        }
        return false;
      }

      const taskStatus = deps.sourceRef.value.taskStatusId === columnId;
      const chunks = taskStatus ? [rows] : chunkBatchRows(rows, BATCH_SET_COLUMN_CHUNK_SIZE);
      const committedEntries: TableUndoCellEntry[] = [];
      let committedCount = 0;

      for (let chunkIndex = 0; chunkIndex < chunks.length; chunkIndex += 1) {
        const chunk = chunks[chunkIndex];
        const receipt = await setColumnValues({
          containerId: deps.containerIdRef.value,
          columnId,
          rows: chunk.map(row => ({ rowId: row.rowId, expectedVersion: row.version })),
          value,
        });

        if (!receipt.ok) {
          if (committedEntries.length > 0) {
            deps.undoHistory.recordStep({ kind: 'cellWrites', cells: committedEntries });
            if (isStructuredColumnType(targetColumn.type)) {
              deps.refreshActiveRows();
            } else {
              deps.notifyStatisticsDataChanged?.();
            }
          }
          if (receipt.code === 'cancelled') return false;
          if (taskStatus && receipt.issues?.length) {
            batchEditError.value = receipt.issues
              .map(issue => {
                const row = formatBatchConflictRowLabel({
                  rowId: issue.rowId,
                  rows: chunk,
                  titleColumnId: titleColId,
                });
                if (issue.code === 'record_unavailable')
                  return formatGridMessage(translate, 'base.grid.batch.editRemovedRow', { row });
                if (issue.code === 'revision_conflict')
                  return formatGridMessage(translate, 'base.grid.batch.editConflictRow', { row });
                return `${row} · ${formatGridWriteFailure(translate, receipt)}`;
              })
              .join(' ');
          } else if (
            receipt.code === 'version_conflict' ||
            receipt.code === 'revision_conflict' ||
            receipt.code === 'not_found'
          ) {
            const rowLabel = formatBatchConflictRowLabel({
              rowId: receipt.rowId,
              rows: chunk,
              titleColumnId: titleColId,
            });
            if (committedCount > 0 && rowLabel) {
              batchEditError.value = formatGridMessage(
                translate,
                'base.grid.batch.editPartialConflictRow',
                { committed: committedCount, chunk: chunkIndex + 1, row: rowLabel }
              );
            } else if (rowLabel) {
              batchEditError.value = formatGridMessage(
                translate,
                'base.grid.batch.editConflictRow',
                { row: rowLabel }
              );
            } else {
              batchEditError.value = formatGridMessage(
                translate,
                'base.grid.batch.editConflictGeneric'
              );
            }
          } else {
            batchEditError.value = formatGridWriteFailure(translate, receipt);
          }
          return false;
        }

        const versionByRowId = new Map(
          receipt.result.map(item => [item.rowId, item.version] as const)
        );
        for (const row of chunk) {
          const nextVersion = versionByRowId.get(row.rowId) ?? row.version + 1;
          const beforeValue = cloneUndoJsonValue(row.cells[columnId] ?? null);
          const afterValue = cloneUndoJsonValue(value);
          committedEntries.push({
            rowId: row.rowId,
            columnId,
            beforeValue,
            afterValue,
            baseVersion: row.version,
            version: nextVersion,
          });
          deps.applyConfirmedWriteUnified(row.rowId, columnId, afterValue, nextVersion);
          committedCount += 1;
        }
      }

      if (committedEntries.length > 0) {
        deps.undoHistory.recordStep({ kind: 'cellWrites', cells: committedEntries });
      }
      if (taskStatus || isStructuredColumnType(targetColumn.type) || deps.displayGrouped.value) {
        deps.refreshActiveRows();
      }
      batchEditDialogOpen.value = false;
      void nextTick(() => {
        deps.viewportRef.value?.focus({ preventScroll: true });
      });
      return true;
    } finally {
      batchActionBusy.value = false;
    }
  }

  async function batchDeleteCheckedRows(): Promise<number> {
    if (batchActionBusy.value || !deps.rowSelection.hasSelection.value) return 0;
    batchActionBusy.value = true;
    try {
      const idCol = deps.columnLayout.allColumnIds.value[0];
      const rows = await deps.rowSelection.resolveCheckedRows({
        columnIds: idCol ? [idCol] : [],
        maxRows: DEFAULT_MAX_ROW_STRUCTURE_BATCH,
        limitErrorKey: 'base.grid.row.deleteTooMany',
      });
      if (!rows || rows.length === 0) return 0;
      const deletedCount = await deps.structureOps.deleteRowsBySnapshots(
        rows.map(row => ({ rowId: row.rowId, version: row.version }))
      );
      if (deletedCount > 0) {
        deps.rowSelection.clearSelection();
      }
      return deletedCount;
    } finally {
      batchActionBusy.value = false;
    }
  }

  return {
    batchActionBusy,
    canBatchEdit,
    batchEditDialogOpen,
    batchEditError,
    openBatchEditDialog,
    closeBatchEditDialog,
    batchSetCheckedColumnValues,
    batchCopyCheckedRows,
    batchDeleteCheckedRows,
  };
}

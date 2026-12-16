import type { JsonValue } from '@app/schemas';
import type { BaseGridCellInput, BaseWindowRow } from '@plugin/base/shared';
import { shallowRef } from 'vue';
import { formatGridMessage, resolveGridText } from '../definitions/gridMessages';
import { formatGridWriteFailure } from '../functions/writeFailures';
import { planBatchPasteWithAppend, type GridRectBounds } from '../functions/gridPasteAndFill';
import { countFilterConditions, normalizeFilterToBaseFilter } from '../functions/gridViewQuery';
import {
  cloneUndoJsonValue,
  type TableUndoCellEntry,
  type TableUndoRowVersion,
} from '../functions/tableUndoStack';
import type {
  GridPasteAndFillOptions,
  GridPendingPasteAppend,
} from '../definitions/gridPasteAndFillTypes';
import type { GridBatchWriter } from './useGridBatchWriter';

/**
 * 粘贴超出表底时先问再加行：预检整块内容、记下待追加的行，确认后逐行新建再一次写入；
 * 任何一步失败都删掉已建的空行，不留半截结果。
 */
export function useGridPasteAppend(options: GridPasteAndFillOptions, writer: GridBatchWriter) {
  const { limits, getTranslate, state, revealFirstIssue, ensureVisibleRowsLoaded } = writer;
  const { applyFailedWriteReceipt, rollbackCreatedRows } = writer;
  const pendingPasteAppend = shallowRef<GridPendingPasteAppend | null>(null);

  function hasActiveSortOrFilter(): boolean {
    if (options.sorts.value.length > 0) return true;
    return countFilterConditions(normalizeFilterToBaseFilter(options.filter.value)) > 0;
  }

  async function preparePasteBeyondBottom(input: {
    readonly targetBounds: GridRectBounds;
    readonly matrix: readonly (readonly string[])[];
    readonly selectAfterSuccess: GridRectBounds;
  }): Promise<boolean> {
    const ops = options.source.value.operations;
    const translate = getTranslate();
    if (!ops?.writeCells) {
      state.value = {
        busy: false,
        summaryMessage: formatGridMessage(translate, 'base.grid.batch.writeUnavailable'),
        issues: [],
      };
      return false;
    }

    const totalRows = input.matrix.length;
    if (totalRows > limits.maxRows) {
      const rejected = planBatchPasteWithAppend({
        targetBounds: input.targetBounds,
        matrix: input.matrix,
        visibleRowCount: options.rowCount.value,
        visibleColumns: options.resolvedColumns.value,
        registry: options.editorRegistry.value,
        getRow: () => undefined,
        limits,
        translate,
      });
      if (!rejected.ok) {
        state.value = {
          busy: false,
          summaryMessage: rejected.summaryMessage,
          issues: rejected.issues,
        };
      }
      return false;
    }

    const visibleColumns = options.resolvedColumns.value;
    const neededColumnIds: string[] = [];
    for (let c = input.targetBounds.startCol; c <= input.targetBounds.endCol; c += 1) {
      const col = visibleColumns[c];
      if (col) neededColumnIds.push(col.id);
    }
    const anchorColIds =
      neededColumnIds.length > 0
        ? neededColumnIds
        : visibleColumns[0]
          ? [visibleColumns[0].id]
          : [];

    state.value = { busy: true, summaryMessage: null, issues: [] };
    try {
      const visibleRowCount = options.rowCount.value;
      const loadedRows =
        visibleRowCount > 0 && input.targetBounds.startRow < visibleRowCount
          ? await ensureVisibleRowsLoaded(
              input.targetBounds.startRow,
              visibleRowCount - 1,
              anchorColIds
            )
          : new Map<number, BaseWindowRow>();

      let lastExistingRowId: string | null = null;
      if (visibleRowCount > 0) {
        const lastIndex = visibleRowCount - 1;
        const cachedLast = loadedRows.get(lastIndex) ?? options.getCachedRow(lastIndex);
        if (cachedLast) {
          lastExistingRowId = cachedLast.rowId;
        } else if (anchorColIds.length > 0) {
          const tailMap = await ensureVisibleRowsLoaded(lastIndex, lastIndex, [anchorColIds[0]]);
          lastExistingRowId = tailMap.get(lastIndex)?.rowId ?? null;
        }
      }

      const plan = planBatchPasteWithAppend({
        targetBounds: input.targetBounds,
        matrix: input.matrix,
        visibleRowCount,
        visibleColumns,
        registry: options.editorRegistry.value,
        getRow: index => loadedRows.get(index) ?? options.getCachedRow(index),
        limits,
        translate,
      });

      if (!plan.ok) {
        state.value = {
          busy: false,
          summaryMessage: plan.summaryMessage,
          issues: plan.issues,
        };
        revealFirstIssue(plan.issues);
        return false;
      }

      const existingBeforeValues = new Map<string, JsonValue>();
      for (const change of plan.existingChanges) {
        const row = loadedRows.get(change.rowIndex) ?? options.getCachedRow(change.rowIndex);
        existingBeforeValues.set(
          `${change.rowId}:${change.columnId}`,
          cloneUndoJsonValue(row?.cells[change.columnId])
        );
      }
      state.value = { busy: false, summaryMessage: null, issues: [] };
      pendingPasteAppend.value = {
        missingRowCount: plan.missingRowCount,
        hasSortOrFilter: hasActiveSortOrFilter(),
        targetBounds: plan.targetBounds,
        existingChanges: plan.existingChanges,
        existingBeforeValues,
        appendRows: plan.appendRows,
        lastExistingRowId,
        selectAfterSuccess: input.selectAfterSuccess,
        busy: false,
      };
      return false;
    } catch (error) {
      state.value = {
        busy: false,
        summaryMessage:
          error instanceof Error
            ? resolveGridText(translate, error.message)
            : formatGridMessage(translate, 'base.grid.batch.writeFailed'),
        issues: [],
      };
      return false;
    }
  }

  function cancelPasteAppend(): void {
    if (pendingPasteAppend.value?.busy) return;
    pendingPasteAppend.value = null;
  }

  async function confirmPasteAppend(): Promise<boolean> {
    const pending = pendingPasteAppend.value;
    if (!pending || pending.busy) return false;
    const ops = options.source.value.operations;
    const translate = getTranslate();
    if (!ops?.addRow || !ops.writeCells) {
      pendingPasteAppend.value = null;
      state.value = {
        busy: false,
        summaryMessage: formatGridMessage(translate, 'base.grid.batch.writeUnavailable'),
        issues: [],
      };
      return false;
    }

    pendingPasteAppend.value = { ...pending, busy: true };
    state.value = { busy: true, summaryMessage: null, issues: [] };

    const createdRows: Array<{ readonly rowId: string; readonly version: number }> = [];
    try {
      let afterRowId = pending.lastExistingRowId;
      for (let i = 0; i < pending.appendRows.length; i += 1) {
        const added = await ops.addRow({
          containerId: options.containerId.value,
          afterRowId,
        });
        if (!added.ok) {
          await rollbackCreatedRows(createdRows);
          pendingPasteAppend.value = null;
          state.value = {
            busy: false,
            summaryMessage: formatGridMessage(translate, 'base.grid.batch.appendAddRowFailed', {
              index: i + 1,
              reason: formatGridWriteFailure(translate, added),
            }),
            issues: [],
          };
          return false;
        }
        createdRows.push(added.result);
        afterRowId = added.result.rowId;
      }

      const cells: BaseGridCellInput[] = [];
      const rowIndexByRowId = new Map<string, number>();

      for (const change of pending.existingChanges) {
        rowIndexByRowId.set(change.rowId, change.rowIndex);
        cells.push({
          rowId: change.rowId,
          columnId: change.columnId,
          expectedVersion: change.expectedVersion,
          value: change.value,
        });
      }
      for (let i = 0; i < pending.appendRows.length; i += 1) {
        const created = createdRows[i];
        const rowPlan = pending.appendRows[i];
        rowIndexByRowId.set(created.rowId, rowPlan.targetRowIndex);
        for (const cell of rowPlan.cells) {
          cells.push({
            rowId: created.rowId,
            columnId: cell.columnId,
            expectedVersion: created.version,
            value: cell.value,
          });
        }
      }

      const receipt = await ops.writeCells({
        containerId: options.containerId.value,
        cells,
      });

      if (!receipt.ok) {
        await rollbackCreatedRows(createdRows);
        pendingPasteAppend.value = null;
        applyFailedWriteReceipt({
          receipt,
          rowIndexByRowId,
          fallbackStartRow: pending.targetBounds.startRow,
        });
        return false;
      }

      const latestVersionByRow = new Map<string, number>();
      for (const item of receipt.result) {
        options.applyConfirmedCellWrite(item.rowId, item.columnId, item.value, item.version);
        latestVersionByRow.set(item.rowId, item.version);
      }
      const existingCells: TableUndoCellEntry[] = pending.existingChanges.map((change, idx) => {
        const res = receipt.result[idx];
        return {
          rowId: change.rowId,
          columnId: change.columnId,
          beforeValue: cloneUndoJsonValue(
            pending.existingBeforeValues.get(`${change.rowId}:${change.columnId}`)
          ),
          afterValue: cloneUndoJsonValue(change.value),
          baseVersion: change.expectedVersion,
          version:
            res?.version ?? latestVersionByRow.get(change.rowId) ?? change.expectedVersion + 1,
        };
      });
      const createdUndoRows: TableUndoRowVersion[] = createdRows.map(row => ({
        rowId: row.rowId,
        baseVersion: 0,
        version: latestVersionByRow.get(row.rowId) ?? row.version,
      }));
      options.onPasteAppendCommitted?.({
        existingCells,
        createdRows: createdUndoRows,
      });

      pendingPasteAppend.value = null;
      state.value = { busy: false, summaryMessage: null, issues: [] };
      options.refreshWindow?.();
      options.refreshAfterStructuredWrite?.();
      if (!pending.hasSortOrFilter) {
        options.selectRangeBounds(pending.selectAfterSuccess);
      }
      return true;
    } catch (error) {
      await rollbackCreatedRows(createdRows);
      pendingPasteAppend.value = null;
      state.value = {
        busy: false,
        summaryMessage:
          error instanceof Error
            ? resolveGridText(translate, error.message)
            : formatGridMessage(translate, 'base.grid.batch.writeFailed'),
        issues: [],
      };
      return false;
    }
  }

  return { pendingPasteAppend, preparePasteBeyondBottom, cancelPasteAppend, confirmPasteAppend };
}

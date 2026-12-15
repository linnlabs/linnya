import { readGridRange } from '../functions/readGridRange';
import type {
  BaseGridCellInput,
  BaseRowQuery,
  BaseRowWindowSource,
  BaseWindowRow,
} from '@plugin/base/shared';
import { computed, shallowRef } from 'vue';
import {
  defaultGridMessageTranslate,
  formatGridMessage,
  resolveGridText,
  type GridTranslateFn,
} from '../definitions/gridMessages';
import { isStructuredColumnType } from '../functions/cellValueParsing';
import {
  DEFAULT_GRID_PASTE_LIMITS,
  type GridBatchCellIssue,
  type GridBatchCellIssueCode,
  type GridBatchPlanResult,
  type GridRectBounds,
} from '../functions/gridPasteAndFill';
import { cloneUndoJsonValue, type TableUndoCellEntry } from '../functions/tableUndoStack';
import type {
  GridPasteAndFillOptions,
  GridPasteAndFillState,
} from '../definitions/gridPasteAndFillTypes';

const PASTE_FETCH_CHUNK_ROWS = 200;

function buildIssueKeyByIndex(rowIndex: number, columnId: string): string {
  return `idx:${rowIndex}:${columnId}`;
}

function buildIssueKeyById(rowId: string, columnId: string): string {
  return `id:${rowId}:${columnId}`;
}

function normalizeReceiptIssueCode(code: string): GridBatchCellIssueCode {
  if (
    code === 'invalid_value' ||
    code === 'readonly' ||
    code === 'out_of_bounds' ||
    code === 'version_conflict' ||
    code === 'not_found'
  ) {
    return code;
  }
  return 'rejected';
}

/**
 * 粘贴、填充、清空和追加行共用的成批写入：持有忙碌、摘要与问题格状态，补齐跨窗口的目标行，
 * 按计划经 `source.operations.writeCells` 原子落库，失败时只标真正出错的格并定位到第一处。
 */
export function useGridBatchWriter(options: GridPasteAndFillOptions) {
  const limits = options.limits ?? DEFAULT_GRID_PASTE_LIMITS;
  const getTranslate = (): GridTranslateFn =>
    options.translate?.value ?? defaultGridMessageTranslate;
  const state = shallowRef<GridPasteAndFillState>({
    busy: false,
    summaryMessage: null,
    issues: [],
  });

  const issueLookup = computed(() => {
    const map = new Map<string, GridBatchCellIssue>();
    for (const issue of state.value.issues) {
      if (!issue.columnId) continue;
      map.set(buildIssueKeyByIndex(issue.rowIndex, issue.columnId), issue);
      if (issue.rowId) {
        map.set(buildIssueKeyById(issue.rowId, issue.columnId), issue);
      }
    }
    return map;
  });

  const hasIssues = computed(() => state.value.issues.length > 0);

  function clearIssues(): void {
    state.value = {
      busy: state.value.busy,
      summaryMessage: null,
      issues: [],
    };
  }

  function getCellIssue(
    rowIndex: number,
    rowId: string | null,
    columnId: string
  ): GridBatchCellIssue | null {
    if (!hasIssues.value) return null;
    if (rowId) {
      const byId = issueLookup.value.get(buildIssueKeyById(rowId, columnId));
      if (byId) return byId;
    }
    return issueLookup.value.get(buildIssueKeyByIndex(rowIndex, columnId)) ?? null;
  }

  function revealFirstIssue(issues: readonly GridBatchCellIssue[]): void {
    const first = issues[0];
    if (!first) return;
    const colIndex = first.columnId
      ? (options.columnIndexById.value.get(first.columnId) ?? null)
      : null;
    const boundedRow =
      options.rowCount.value > 0
        ? Math.min(Math.max(0, first.rowIndex), options.rowCount.value - 1)
        : null;
    options.revealCell(boundedRow, colIndex);
  }

  async function ensureVisibleRowsLoaded(
    startRow: number,
    endRow: number,
    columnIds: readonly string[]
  ): Promise<Map<number, BaseWindowRow>> {
    const rowsByIndex = new Map<number, BaseWindowRow>();
    const clampedEnd = Math.min(endRow, options.rowCount.value - 1);
    if (clampedEnd < startRow || columnIds.length === 0) return rowsByIndex;

    const query: BaseRowQuery = {
      containerId: options.containerId.value,
      ...(options.filter.value ? { filter: options.filter.value } : {}),
      sorts: options.sorts.value,
    };

    for (let cursor = startRow; cursor <= clampedEnd; cursor += PASTE_FETCH_CHUNK_ROWS) {
      const chunkEnd = Math.min(clampedEnd, cursor + PASTE_FETCH_CHUNK_ROWS - 1);
      const chunkLen = chunkEnd - cursor + 1;
      if (options.isRangeLoaded(cursor, chunkEnd, columnIds)) {
        for (let i = cursor; i <= chunkEnd; i += 1) {
          const cached = options.getCachedRow(i);
          if (cached) rowsByIndex.set(i, cached);
        }
        continue;
      }

      const rows = await readGridRange(
        options.source.value,
        query,
        columnIds,
        cursor,
        chunkLen,
        options.locateRow
      );
      rows.forEach((row, i) => {
        if (row) rowsByIndex.set(cursor + i, row);
      });
    }

    return rowsByIndex;
  }

  function applyFailedWriteReceipt(params: {
    readonly receipt: Extract<
      Awaited<ReturnType<NonNullable<BaseRowWindowSource['operations']>['writeCells']>>,
      { readonly ok: false }
    >;
    readonly rowIndexByRowId: ReadonlyMap<string, number>;
    readonly fallbackStartRow: number;
  }): void {
    const translate = getTranslate();
    // 后端原子回滚会在未出错格上填 rolled_back，界面只标真正触发失败的格。
    const directFailures = params.receipt.cells.filter(item => item.code !== 'rolled_back');
    const failingEntries = directFailures.length > 0 ? directFailures : params.receipt.cells;
    const hasRolledBackCells = params.receipt.cells.some(item => item.code === 'rolled_back');
    const isWholeBatchRollback = hasRolledBackCells || params.rowIndexByRowId.size > 1;
    const isClaimedTaskRejection =
      params.receipt.code === 'user_interface_required' ||
      failingEntries.some(item => item.code === 'user_interface_required');
    const resolvedMessage = resolveGridText(translate, params.receipt.message);
    // 多行粘贴触发后端原子回滚时，顶部摘要明确告知整批未写入，避免误以为普通行已落库。
    const summaryMessage =
      isWholeBatchRollback && isClaimedTaskRejection
        ? formatGridMessage(translate, 'base.grid.batch.claimedTaskRejected')
        : isWholeBatchRollback
          ? formatGridMessage(translate, 'base.grid.batch.atomicRollbackRejected', {
              reason: resolvedMessage,
            })
          : resolvedMessage;
    const mappedIssues: GridBatchCellIssue[] = failingEntries.map(item => ({
      rowIndex: params.rowIndexByRowId.get(item.rowId) ?? params.fallbackStartRow,
      rowId: item.rowId,
      columnId: item.columnId,
      code: normalizeReceiptIssueCode(item.code),
      message: resolvedMessage,
    }));
    state.value = {
      busy: false,
      summaryMessage,
      issues: mappedIssues,
    };
    revealFirstIssue(mappedIssues);
  }

  async function rollbackCreatedRows(
    createdRows: readonly { readonly rowId: string; readonly version: number }[]
  ): Promise<void> {
    if (createdRows.length === 0) return;
    const ops = options.source.value.operations;
    if (!ops) return;
    try {
      if (ops.deleteRows) {
        await ops.deleteRows({
          containerId: options.containerId.value,
          rows: createdRows.map(row => ({ rowId: row.rowId, expectedVersion: row.version })),
        });
        return;
      }
      for (let i = createdRows.length - 1; i >= 0; i -= 1) {
        const row = createdRows[i];
        await ops.deleteRow({
          containerId: options.containerId.value,
          rowId: row.rowId,
          expectedVersion: row.version,
        });
      }
    } catch {
      // 尽力回滚已新建空行，避免掩盖原始失败信息。
    }
  }

  async function executeBatchPlan(input: {
    readonly targetBounds: GridRectBounds;
    readonly selectAfterSuccess: GridRectBounds;
    readonly buildPlan: (
      getRow: (index: number) => BaseWindowRow | undefined
    ) => GridBatchPlanResult;
  }): Promise<boolean> {
    const writeCells = options.source.value.operations?.writeCells;
    const translate = getTranslate();
    if (!writeCells) {
      state.value = {
        busy: false,
        summaryMessage: formatGridMessage(translate, 'base.grid.batch.writeUnavailable'),
        issues: [],
      };
      return false;
    }

    const rowCount = input.targetBounds.endRow - input.targetBounds.startRow + 1;
    if (rowCount > limits.maxRows) {
      const rejected = input.buildPlan(() => undefined);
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

    state.value = {
      busy: true,
      summaryMessage: null,
      issues: [],
    };

    try {
      const loadedRows = await ensureVisibleRowsLoaded(
        input.targetBounds.startRow,
        input.targetBounds.endRow,
        neededColumnIds
      );
      const plan = input.buildPlan(index => loadedRows.get(index) ?? options.getCachedRow(index));

      if (!plan.ok) {
        state.value = {
          busy: false,
          summaryMessage: plan.summaryMessage,
          issues: plan.issues,
        };
        revealFirstIssue(plan.issues);
        return false;
      }

      const cells: BaseGridCellInput[] = plan.changes.map(change => ({
        rowId: change.rowId,
        columnId: change.columnId,
        expectedVersion: change.expectedVersion,
        value: change.value,
      }));
      const receipt = await writeCells({
        containerId: options.containerId.value,
        cells,
      });

      if (!receipt.ok) {
        const rowIndexByRowId = new Map<string, number>();
        for (const change of plan.changes) {
          rowIndexByRowId.set(change.rowId, change.rowIndex);
        }
        applyFailedWriteReceipt({
          receipt,
          rowIndexByRowId,
          fallbackStartRow: input.targetBounds.startRow,
        });
        return false;
      }

      const writtenColIds = new Set<string>();
      const undoEntries: TableUndoCellEntry[] = [];
      for (let i = 0; i < receipt.result.length; i += 1) {
        const item = receipt.result[i];
        const planned = plan.changes[i];
        const prevRow = planned
          ? (loadedRows.get(planned.rowIndex) ?? options.getCachedRow(planned.rowIndex))
          : undefined;
        options.applyConfirmedCellWrite(item.rowId, item.columnId, item.value, item.version);
        writtenColIds.add(item.columnId);
        if (planned) {
          undoEntries.push({
            rowId: item.rowId,
            columnId: item.columnId,
            beforeValue: cloneUndoJsonValue(prevRow?.cells[item.columnId]),
            afterValue: cloneUndoJsonValue(item.value),
            baseVersion: planned.expectedVersion,
            version: item.version,
          });
        }
      }
      if (undoEntries.length > 0) {
        options.onBatchWriteCommitted?.(undoEntries);
      }
      const touchedStructured = visibleColumns.some(
        col => writtenColIds.has(col.id) && isStructuredColumnType(col.type)
      );
      if (touchedStructured) {
        options.refreshAfterStructuredWrite?.();
      }

      state.value = {
        busy: false,
        summaryMessage: null,
        issues: [],
      };
      options.selectRangeBounds(input.selectAfterSuccess);
      return true;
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

  return {
    limits,
    getTranslate,
    state,
    hasIssues,
    clearIssues,
    getCellIssue,
    revealFirstIssue,
    ensureVisibleRowsLoaded,
    applyFailedWriteReceipt,
    rollbackCreatedRows,
    executeBatchPlan,
  };
}

export type GridBatchWriter = ReturnType<typeof useGridBatchWriter>;

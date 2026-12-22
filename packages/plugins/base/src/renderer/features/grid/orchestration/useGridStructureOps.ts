import type {
  BaseRowQuery,
  BaseRowWindowSource,
  BaseSort,
  BaseView,
  BaseWindowRow,
} from '@plugin/base/shared';
import { getCurrentScope, onBeforeUnmount, shallowRef, watch, type ComputedRef, type Ref } from 'vue';
import type { GridCellEditorRegistry } from '../definitions/cellEditorRegistry';
import {
  defaultGridMessageTranslate,
  formatGridMessage,
  resolveGridText,
  type GridTranslateFn,
} from '../definitions/gridMessages';
import type { BaseGridColumn, BaseGridDateGroupUnit } from '../definitions/gridTypes';
import type { GridCellAddress, GridNormalizedBounds } from '../functions/gridSelection';
import {
  DEFAULT_MAX_ROW_STRUCTURE_BATCH,
  checkManualRowReorderAllowed,
  planRowDragReorder,
  isGroupRowMoveAllowed,
  type GridRowMove,
  type GridDropPlacement,
} from '../functions/gridStructureOps';
import type { GridGroupSection } from '../functions/gridGrouping';
import { formatGridWriteFailure } from '../functions/writeFailures';
import { createTableRow } from './createTableRow';
import {
  useGridColumnLayoutOps,
  type ColumnDragState,
  type ColumnWidthPreview,
} from './useGridColumnLayoutOps';

export type { ColumnDragState, ColumnWidthPreview };

const STRUCTURE_FETCH_CHUNK_ROWS = 200;

export interface RowDragState {
  readonly draggedRowIndex: number;
  readonly targetRowIndex: number | null;
  readonly placement: GridDropPlacement;
}

export interface GridPendingRowRestore {
  readonly rows: readonly { readonly rowId: string; readonly version: number }[];
}

interface GroupReorderScope {
  readonly section: GridGroupSection;
  readonly group: NonNullable<BaseRowQuery['group']>;
}

export interface GridStructureOpsOptions {
  readonly source: Ref<BaseRowWindowSource>;
  readonly containerId: Ref<string>;
  readonly filter: Ref<BaseView['filter'] | undefined>;
  readonly sorts: Ref<readonly BaseSort[]>;
  readonly rowCount: Ref<number>;
  readonly resolvedColumns: ComputedRef<readonly BaseGridColumn[]>;
  readonly allColumnIds: ComputedRef<readonly string[]>;
  readonly hiddenColumns?: ComputedRef<readonly BaseGridColumn[]>;
  readonly asOf?: Ref<number | undefined>;
  readonly groupDateUnit?: Ref<BaseGridDateGroupUnit | undefined>;
  readonly editorRegistry: Ref<GridCellEditorRegistry>;
  readonly selectionBounds: ComputedRef<GridNormalizedBounds | null>;
  readonly activeCell: ComputedRef<GridCellAddress | null>;
  readonly getCachedRow: (rowIndex: number) => BaseWindowRow | undefined;
  readonly getLoadedRowRange: () => { readonly first: number; readonly last: number };
  readonly refreshWindow: () => void;
  readonly getGroupReorderScope?: (rowIndex: number) => GroupReorderScope | undefined;
  readonly beginRowMove?: (plan: GridRowMove) => ((confirmed: boolean) => void) | false | undefined;
  readonly focusRowById: (rowId: string) => Promise<void>;
  readonly openRowDetail?: (rowId: string) => void;
  readonly onRowAdded?: (row: { readonly rowId: string; readonly version: number }) => void;
  readonly onRowsDeleted?: (
    rows: readonly { readonly rowId: string; readonly baseVersion: number; readonly version: number }[]
  ) => void;
  readonly onRowsMoved?: (payload: {
    readonly rows: readonly {
      readonly rowId: string;
      readonly baseVersion: number;
      readonly version: number;
    }[];
    readonly previousAfterRowId: string | null;
    readonly nextAfterRowId: string | null;
  }) => void;
  readonly translate?: Ref<GridTranslateFn>;
}

/**
 * 编排网格内列操作（调宽/自适应、拖序、隐藏与恢复隐藏列）与行操作（下方新增、原子多行删除/恢复与原子多行拖序），
 * 全部通过共享合同 `source.operations` 落库。
 */
export function useGridStructureOps(options: GridStructureOpsOptions) {
  const scope = getCurrentScope();
  const getTranslate = (): GridTranslateFn =>
    options.translate?.value ?? defaultGridMessageTranslate;
  const noticeMessage = shallowRef<string | null>(null);
  const noticeIsError = shallowRef<boolean>(true);
  const pendingRowRestore = shallowRef<GridPendingRowRestore | null>(null);
  const rowDrag = shallowRef<RowDragState | null>(null);
  let reordering = false;

  const columnOps = useGridColumnLayoutOps({
    source: options.source,
    containerId: options.containerId,
    rowCount: options.rowCount,
    resolvedColumns: options.resolvedColumns,
    allColumnIds: options.allColumnIds,
    hiddenColumns: options.hiddenColumns,
    editorRegistry: options.editorRegistry,
    getCachedRow: options.getCachedRow,
    getLoadedRowRange: options.getLoadedRowRange,
    noticeMessage,
    noticeIsError,
    getTranslate,
  });

  watch(options.source, () => {
    pendingRowRestore.value = null;
  });

  function setNotice(message: string | null, isError = true): void {
    noticeIsError.value = isError;
    noticeMessage.value = message;
  }

  function clearNotice(): void {
    noticeMessage.value = null;
    noticeIsError.value = true;
  }

  function clearPendingRowRestore(): void {
    pendingRowRestore.value = null;
  }

  async function resolveRowSnapshotsForRange(
    startRow: number,
    endRow: number,
    scope?: GroupReorderScope,
    readCached = true
  ): Promise<readonly { readonly rowId: string; readonly version: number }[] | null> {
    const count = endRow - startRow + 1;
    if (count <= 0) return [];
    const firstColId = options.allColumnIds.value[0];
    if (!firstColId) return null;

    const query: BaseRowQuery = {
      containerId: options.containerId.value,
      ...(options.filter.value ? { filter: options.filter.value } : {}),
      sorts: options.sorts.value,
      ...(scope ? { group: scope.group } : {}),
    };
    const groupStart = scope?.section.firstDataFlatIndex ?? 0;

    const snapshots: Array<{ readonly rowId: string; readonly version: number }> = [];
    for (let cursor = startRow; cursor <= endRow; cursor += STRUCTURE_FETCH_CHUNK_ROWS) {
      const chunkEnd = Math.min(endRow, cursor + STRUCTURE_FETCH_CHUNK_ROWS - 1);
      let allCached = readCached;
      for (let i = cursor; allCached && i <= chunkEnd; i += 1) {
        if (!options.getCachedRow(i)) {
          allCached = false;
          break;
        }
      }
      if (allCached) {
        for (let i = cursor; i <= chunkEnd; i += 1) {
          const cached = options.getCachedRow(i);
          if (cached) snapshots.push({ rowId: cached.rowId, version: cached.version });
        }
        continue;
      }

      const page = await options.source.value.readWindow({
        ...query,
        columnIds: [firstColId],
        window: { kind: 'range', start: cursor - groupStart, limit: chunkEnd - cursor + 1 },
      });
      for (const row of page.rows) {
        snapshots.push({ rowId: row.rowId, version: row.version });
      }
    }
    return snapshots.length === count ? snapshots : null;
  }

  async function resolveSingleRowId(rowIndex: number | null, scope?: GroupReorderScope): Promise<string | null> {
    if (rowIndex === null) return null;
    const cached = options.getCachedRow(rowIndex);
    if (cached) return cached.rowId;
    const fetched = await resolveRowSnapshotsForRange(rowIndex, rowIndex, scope);
    return fetched?.[0]?.rowId ?? null;
  }

  async function resolveManualPredecessor(rowId: string): Promise<string | null> {
    // 组头不是记录。移到组首时，从手动顺序查询组首记录的真实前一行。
    const index = await options.source.value.locate({
      containerId: options.containerId.value,
      filter: options.filter.value,
      sorts: options.sorts.value,
    }, rowId);
    if (index === null) throw new Error(formatGridMessage(getTranslate(), 'base.grid.row.reorderResolveFailed'));
    if (index === 0) return null;
    const rows = await resolveRowSnapshotsForRange(index - 1, index - 1, undefined, false);
    if (!rows?.[0]) throw new Error(formatGridMessage(getTranslate(), 'base.grid.row.reorderResolveFailed'));
    return rows[0].rowId;
  }

  // ---------- 新增一行（在指定行或当前行下方）----------
  async function insertRowBelowIndex(rowIndex: number | null): Promise<string | null> {
    const afterRowId =
      rowIndex !== null
        ? (options.getCachedRow(rowIndex)?.rowId ?? (await resolveSingleRowId(rowIndex)))
        : null;
    return insertRowAfter(afterRowId);
  }

  /**
   * 按稳定行 ID 在其下方新增一行；行菜单按位置解析出 ID 后也走这里，
   * 记录详情的“更多”菜单直接拿当前记录的 ID 调用，执行逻辑只有这一份。
   */
  async function insertRowAfter(afterRowId: string | null): Promise<string | null> {
    const translate = getTranslate();
    const addRow = options.source.value.operations?.addRow;
    if (!addRow) {
      noticeMessage.value = formatGridMessage(translate, 'base.grid.row.insertUnavailable');
      return null;
    }

    try {
      const receipt = await createTableRow({
        source: options.source.value,
        containerId: options.containerId.value,
        filter: options.filter.value,
        sorts: options.sorts.value,
        asOf: options.asOf?.value,
        groupDateUnit: options.groupDateUnit?.value,
        columns: options.resolvedColumns.value,
        hiddenColumns: options.hiddenColumns?.value,
        afterRowId,
        translate,
        openRowDetail: options.openRowDetail,
        isActive: () => Boolean(scope?.active),
      });
      if (!receipt.ok) {
        noticeMessage.value = formatGridWriteFailure(translate, receipt);
        return null;
      }
      noticeMessage.value = null;
      options.refreshWindow();
      const newRowId = receipt.result.rowId;
      await options.focusRowById(newRowId);
      return newRowId;
    } catch (error) {
      noticeMessage.value =
        error instanceof Error
          ? resolveGridText(translate, error.message)
          : formatGridMessage(translate, 'base.grid.row.insertUnavailable');
      return null;
    }
  }

  async function insertRowBelowActive(): Promise<string | null> {
    const active = options.activeCell.value;
    return insertRowBelowIndex(active ? active.rowIndex : null);
  }

  // ---------- 复制指定行（落库并定位到副本）----------
  async function duplicateRowAt(rowIndex: number): Promise<string | null> {
    const snapshots = await resolveRowSnapshotsForRange(rowIndex, rowIndex);
    const target = snapshots?.[0];
    if (!target) {
      noticeMessage.value = formatGridMessage(getTranslate(), 'base.grid.row.duplicateUnavailable');
      return null;
    }
    return duplicateRecord(target);
  }

  /** 按稳定行 ID 与版本复制一条记录；行菜单与记录详情共用。 */
  async function duplicateRecord(target: {
    readonly rowId: string;
    readonly version: number;
  }): Promise<string | null> {
    const translate = getTranslate();
    const duplicateRow = options.source.value.operations?.duplicateRow;
    if (!duplicateRow) {
      noticeMessage.value = formatGridMessage(translate, 'base.grid.row.duplicateUnavailable');
      return null;
    }

    try {
      const receipt = await duplicateRow({
        containerId: options.containerId.value,
        rowId: target.rowId,
        expectedVersion: target.version,
      });
      if (!receipt.ok) {
        noticeMessage.value = formatGridWriteFailure(translate, receipt);
        return null;
      }
      noticeMessage.value = null;
      options.onRowAdded?.({ rowId: receipt.result.rowId, version: receipt.result.version });
      options.refreshWindow();
      const duplicatedRowId = receipt.result.rowId;
      await options.focusRowById(duplicatedRowId);
      return duplicatedRowId;
    } catch (error) {
      noticeMessage.value =
        error instanceof Error
          ? resolveGridText(translate, error.message)
          : formatGridMessage(translate, 'base.grid.row.duplicateUnavailable');
      return null;
    }
  }

  async function deleteRowsBySnapshots(
    targets: readonly { readonly rowId: string; readonly version: number }[]
  ): Promise<number> {
    const translate = getTranslate();
    const operations = options.source.value.operations;
    if (!operations) {
      noticeMessage.value = formatGridMessage(translate, 'base.grid.row.deleteUnavailable');
      return 0;
    }
    if (targets.length === 0) return 0;

    if (targets.length > DEFAULT_MAX_ROW_STRUCTURE_BATCH) {
      setNotice(
        formatGridMessage(translate, 'base.grid.row.deleteTooMany', {
          maxRows: DEFAULT_MAX_ROW_STRUCTURE_BATCH,
          count: targets.length,
        }),
        false
      );
      return 0;
    }

    if (targets.length > 1 && !operations.deleteRows) {
      noticeMessage.value = formatGridMessage(translate, 'base.grid.row.deleteBatchUnavailable');
      return 0;
    }

    let deletedEntries: readonly { readonly rowId: string; readonly version: number }[] = [];
    try {
      if (operations.deleteRows) {
        const receipt = await operations.deleteRows({
          containerId: options.containerId.value,
          rows: targets.map(t => ({ rowId: t.rowId, expectedVersion: t.version })),
        });
        if (!receipt.ok) {
          noticeMessage.value = formatGridWriteFailure(translate, receipt);
          return 0;
        }
        deletedEntries = receipt.result;
      } else if (operations.deleteRow) {
        const single = targets[0];
        const receipt = await operations.deleteRow({
          containerId: options.containerId.value,
          rowId: single.rowId,
          expectedVersion: single.version,
        });
        if (!receipt.ok) {
          noticeMessage.value = formatGridWriteFailure(translate, receipt);
          return 0;
        }
        deletedEntries = [receipt.result];
      } else {
        noticeMessage.value = formatGridMessage(translate, 'base.grid.row.deleteUnavailable');
        return 0;
      }
    } catch (error) {
      noticeMessage.value =
        error instanceof Error
          ? resolveGridText(translate, error.message)
          : formatGridMessage(translate, 'base.grid.row.deleteUnavailable');
      return 0;
    }

    noticeMessage.value = null;
    options.onRowsDeleted?.(
      deletedEntries.map((entry, idx) => ({
        rowId: entry.rowId,
        baseVersion: targets[idx]?.version ?? Math.max(0, entry.version - 1),
        version: entry.version,
      }))
    );
    pendingRowRestore.value =
      (operations.restoreRows || (deletedEntries.length === 1 && operations.restoreRow)) &&
      deletedEntries.length > 0
        ? { rows: deletedEntries }
        : null;
    options.refreshWindow();
    return deletedEntries.length;
  }

  // ---------- 删除指定区间或选中的行（多行走原子 deleteRows，删除后提供可恢复提示）----------
  async function deleteRowRange(startRow: number, endRow: number): Promise<number> {
    const translate = getTranslate();
    const operations = options.source.value.operations;
    if (!operations) {
      noticeMessage.value = formatGridMessage(translate, 'base.grid.row.deleteUnavailable');
      return 0;
    }
    const count = endRow - startRow + 1;
    if (count <= 0 || options.rowCount.value <= 0) return 0;

    if (count > DEFAULT_MAX_ROW_STRUCTURE_BATCH) {
      setNotice(
        formatGridMessage(translate, 'base.grid.row.deleteTooMany', {
          maxRows: DEFAULT_MAX_ROW_STRUCTURE_BATCH,
          count,
        }),
        false
      );
      return 0;
    }

    const targets = await resolveRowSnapshotsForRange(startRow, endRow);
    if (!targets || targets.length === 0) {
      noticeMessage.value = formatGridMessage(translate, 'base.grid.row.deleteResolveFailed');
      return 0;
    }

    return deleteRowsBySnapshots(targets);
  }

  async function deleteSelectedRows(): Promise<number> {
    const bounds = options.selectionBounds.value;
    if (!bounds || options.rowCount.value <= 0) return 0;
    return deleteRowRange(bounds.startRow, bounds.endRow);
  }

  async function deleteRowAt(rowIndex: number): Promise<number> {
    const bounds = options.selectionBounds.value;
    if (
      bounds &&
      bounds.rowCount > 1 &&
      rowIndex >= bounds.startRow &&
      rowIndex <= bounds.endRow
    ) {
      return deleteRowRange(bounds.startRow, bounds.endRow);
    }
    return deleteRowRange(rowIndex, rowIndex);
  }

  async function restoreLastDeletedRows(): Promise<number> {
    const translate = getTranslate();
    const pending = pendingRowRestore.value;
    if (!pending || pending.rows.length === 0) return 0;
    const operations = options.source.value.operations;
    const batchMode = pending.rows.length > 1 || Boolean(operations?.restoreRows);

    if (batchMode && pending.rows.length > 1 && !operations?.restoreRows) {
      noticeMessage.value = formatGridMessage(translate, 'base.grid.row.restoreBatchUnavailable');
      pendingRowRestore.value = null;
      return 0;
    }

    if (!operations?.restoreRows && !operations?.restoreRow) {
      noticeMessage.value = formatGridMessage(translate, 'base.grid.row.restoreUnavailable');
      pendingRowRestore.value = null;
      return 0;
    }

    let restoredEntries: readonly { readonly rowId: string; readonly version: number }[] = [];
    try {
      if (operations.restoreRows) {
        const receipt = await operations.restoreRows({
          containerId: options.containerId.value,
          rows: pending.rows.map(target => ({
            rowId: target.rowId,
            expectedVersion: target.version,
          })),
        });
        if (!receipt.ok) {
          const isConflict =
            receipt.code === 'version_conflict' ||
            receipt.code === 'revision_conflict' ||
            receipt.code === 'record_unavailable' ||
            receipt.code === 'not_found';
          noticeMessage.value = isConflict
            ? formatGridMessage(translate, 'base.grid.row.restoreBatchConflict', {
                count: pending.rows.length,
              })
            : formatGridWriteFailure(translate, receipt);
          pendingRowRestore.value = null;
          return 0;
        }
        restoredEntries = receipt.result;
      } else if (operations.restoreRow) {
        const single = pending.rows[0];
        const receipt = await operations.restoreRow({
          containerId: options.containerId.value,
          rowId: single.rowId,
          expectedVersion: single.version,
        });
        if (!receipt.ok) {
          noticeMessage.value = formatGridWriteFailure(translate, receipt);
          pendingRowRestore.value = null;
          return 0;
        }
        restoredEntries = [receipt.result];
      }
    } catch (error) {
      noticeMessage.value =
        error instanceof Error
          ? resolveGridText(translate, error.message)
          : formatGridMessage(translate, 'base.grid.row.restoreUnavailable');
      return 0;
    }

    pendingRowRestore.value = null;
    noticeMessage.value = null;
    if (restoredEntries.length > 0) {
      options.refreshWindow();
      await options.focusRowById(restoredEntries[0].rowId);
    }
    return restoredEntries.length;
  }

  // ---------- 拖动改手动行顺序（多行走原子 moveRows；排序时禁止并说明原因）----------
  async function reorderRowsByIndices(
    draggedRowIndex: number,
    targetRowIndex: number,
    placement: GridDropPlacement
  ): Promise<boolean> {
    if (reordering) return false;
    const translate = getTranslate();
    const allowedCheck = checkManualRowReorderAllowed(options.sorts.value, translate);
    if (!allowedCheck.allowed) {
      setNotice(allowedCheck.reason, false);
      return false;
    }

    const bounds = options.selectionBounds.value;
    const plan = planRowDragReorder({
      draggedRowIndex,
      targetRowIndex,
      placement,
      selectionRowRange: bounds ? { startRow: bounds.startRow, endRow: bounds.endRow } : null,
      totalRows: options.rowCount.value,
      translate,
    });
    if (!plan.ok) {
      setNotice(plan.message, false);
      return false;
    }
    if (!plan.changed) return true;

    const operations = options.source.value.operations;
    if (!operations) {
      noticeMessage.value = formatGridMessage(translate, 'base.grid.row.reorderUnavailable');
      return false;
    }

    const moveStart = plan.movingRowIndices[0];
    const moveEnd = plan.movingRowIndices[plan.movingRowIndices.length - 1];
    const scope = options.getGroupReorderScope?.(draggedRowIndex);
    const groupStart = scope?.section.firstDataFlatIndex;
    if (scope && !isGroupRowMoveAllowed(
      moveStart, moveEnd, scope.section, options.getGroupReorderScope?.(targetRowIndex)?.section
    )) {
      setNotice(formatGridMessage(translate, 'base.grid.row.dragWithinGroup'), false);
      return false;
    }
    const movingRows = await resolveRowSnapshotsForRange(moveStart, moveEnd, scope);
    if (!movingRows || movingRows.length !== plan.movingRowIndices.length) {
      noticeMessage.value = formatGridMessage(translate, 'base.grid.row.reorderResolveFailed');
      return false;
    }

    if (movingRows.length > 1 && !operations.moveRows) {
      noticeMessage.value = formatGridMessage(translate, 'base.grid.row.reorderBatchUnavailable');
      return false;
    }

    if (reordering) return false;
    let finish: ((confirmed: boolean) => void) | undefined;
    let initialAfterRowId: string | null = null;
    let previousAfterRowId: string | null = null;
    let movedReceipts: readonly { readonly rowId: string; readonly version: number }[] = [];
    let confirmed = false;
    reordering = true;
    try {
      const atGroupStart = groupStart !== undefined && plan.afterRowIndex === groupStart - 1;
      [initialAfterRowId, previousAfterRowId] = await Promise.all([
        atGroupStart ? resolveSingleRowId(groupStart, scope) : resolveSingleRowId(plan.afterRowIndex, scope),
        moveStart === groupStart ? Promise.resolve(movingRows[0].rowId) :
          resolveSingleRowId(moveStart > 0 ? moveStart - 1 : null, scope),
      ]);
      if (plan.afterRowIndex !== null && initialAfterRowId === null) {
        throw new Error(formatGridMessage(translate, 'base.grid.row.reorderResolveFailed'));
      }
      const pendingMove = options.beginRowMove?.({
        first: moveStart, last: moveEnd, after: plan.afterRowIndex, section: scope?.section,
      });
      if (pendingMove === false) return false;
      finish = pendingMove;
      if (atGroupStart && initialAfterRowId) initialAfterRowId = await resolveManualPredecessor(initialAfterRowId);
      if (moveStart === groupStart && previousAfterRowId) previousAfterRowId = await resolveManualPredecessor(previousAfterRowId);
      const receipt = operations.moveRows
        ? await operations.moveRows({
            containerId: options.containerId.value,
            rows: movingRows.map(r => ({ rowId: r.rowId, expectedVersion: r.version })),
            afterRowId: initialAfterRowId,
          })
        : await operations.moveRow({
            containerId: options.containerId.value,
            rowId: movingRows[0].rowId,
            expectedVersion: movingRows[0].version,
            afterRowId: initialAfterRowId,
          });
      if (!receipt.ok) {
        noticeMessage.value = formatGridWriteFailure(translate, receipt);
        return false;
      }
      movedReceipts = Array.isArray(receipt.result) ? receipt.result : [receipt.result];
      confirmed = true;
    } catch (error) {
      noticeMessage.value =
        error instanceof Error
          ? resolveGridText(translate, error.message)
          : formatGridMessage(translate, 'base.grid.row.reorderUnavailable');
      return false;
    } finally {
      reordering = false;
      finish?.(confirmed);
    }

    noticeMessage.value = null;
    options.onRowsMoved?.({
      rows: movedReceipts.map((entry, idx) => ({
        rowId: entry.rowId,
        baseVersion: movingRows[idx]?.version ?? Math.max(0, entry.version - 1),
        version: entry.version,
      })),
      previousAfterRowId,
      nextAfterRowId: initialAfterRowId,
    });
    if (!finish) options.refreshWindow();
    return true;
  }

  function resolveRowDropTarget(
    event: MouseEvent
  ): { readonly rowIndex: number; readonly placement: GridDropPlacement } | null {
    const rowEl =
      (event.target instanceof Element
        ? event.target.closest<HTMLElement>('.base-grid__row[data-row-index]')
        : null) ??
      (typeof document !== 'undefined'
        ? document
            .elementFromPoint(event.clientX, event.clientY)
            ?.closest<HTMLElement>('.base-grid__row[data-row-index]') ?? null
        : null);
    if (!rowEl || rowEl.dataset.rowIndex === undefined) return null;
    const rowIndex = Number(rowEl.dataset.rowIndex);
    if (!Number.isSafeInteger(rowIndex)) return null;
    const rect = rowEl.getBoundingClientRect();
    const placement: GridDropPlacement =
      event.clientY < rect.top + rect.height * 0.5 ? 'before' : 'after';
    return { rowIndex, placement };
  }

  function onRowDragMove(event: MouseEvent): void {
    const current = rowDrag.value;
    if (!current) return;
    const hit = resolveRowDropTarget(event);
    if (!hit) return;
    rowDrag.value = {
      draggedRowIndex: current.draggedRowIndex,
      targetRowIndex: hit.rowIndex,
      placement: hit.placement,
    };
  }

  const ROW_DRAG_THRESHOLD_PX = 4;
  let pendingRowHandlePress: {
    readonly rowIndex: number;
    readonly startX: number;
    readonly startY: number;
    readonly canDrag: boolean;
    readonly onClick?: () => void;
    startedDrag: boolean;
  } | null = null;

  function cleanupRowDragListeners(): void {
    if (typeof window !== 'undefined') {
      window.removeEventListener('mousemove', onRowHandlePointerMove);
      window.removeEventListener('mouseup', onRowHandlePointerUp);
    }
  }

  function onRowHandlePointerMove(event: MouseEvent): void {
    const press = pendingRowHandlePress;
    if (!press) return;
    if (!press.startedDrag) {
      const distance = Math.hypot(event.clientX - press.startX, event.clientY - press.startY);
      if (distance < ROW_DRAG_THRESHOLD_PX) return;
      if (!press.canDrag) {
        cleanupRowDragListeners();
        pendingRowHandlePress = null;
        return;
      }
      const allowedCheck = checkManualRowReorderAllowed(options.sorts.value, getTranslate());
      if (!allowedCheck.allowed) {
        setNotice(allowedCheck.reason, false);
        cleanupRowDragListeners();
        pendingRowHandlePress = null;
        return;
      }
      press.startedDrag = true;
      rowDrag.value = {
        draggedRowIndex: press.rowIndex,
        targetRowIndex: press.rowIndex,
        placement: 'after',
      };
    }
    onRowDragMove(event);
  }

  function onRowHandlePointerUp(): void {
    cleanupRowDragListeners();
    const press = pendingRowHandlePress;
    pendingRowHandlePress = null;
    if (!press) return;
    if (press.startedDrag) {
      const active = rowDrag.value;
      rowDrag.value = null;
      if (active && active.targetRowIndex !== null) {
        void reorderRowsByIndices(active.draggedRowIndex, active.targetRowIndex, active.placement);
      }
      return;
    }
    press.onClick?.();
  }

  function onRowDragHandleMouseDown(
    rowIndex: number,
    event: MouseEvent,
    pressOptions?: { readonly canDrag?: boolean; readonly onClick?: () => void }
  ): void {
    if (event.button !== 0) return;
    cleanupRowDragListeners();
    pendingRowHandlePress = {
      rowIndex,
      startX: event.clientX,
      startY: event.clientY,
      canDrag: pressOptions?.canDrag ?? true,
      onClick: pressOptions?.onClick,
      startedDrag: false,
    };
    if (typeof window !== 'undefined') {
      window.addEventListener('mousemove', onRowHandlePointerMove);
      window.addEventListener('mouseup', onRowHandlePointerUp);
    }
  }

  onBeforeUnmount(() => {
    cleanupRowDragListeners();
    pendingRowHandlePress = null;
    rowDrag.value = null;
  });

  return {
    noticeMessage,
    noticeIsError,
    pendingRowRestore,
    columnWidthPreview: columnOps.columnWidthPreview,
    resizingColumnId: columnOps.resizingColumnId,
    columnDrag: columnOps.columnDrag,
    rowDrag,
    clearNotice,
    clearPendingRowRestore,
    currentLayoutTarget: columnOps.currentLayoutTarget,
    updateLayoutRevision: columnOps.updateLayoutRevision,
    commitColumnWidth: columnOps.commitColumnWidth,
    autoFitColumnWidth: columnOps.autoFitColumnWidth,
    onColumnResizeMouseDown: columnOps.onColumnResizeMouseDown,
    reorderColumns: columnOps.reorderColumns,
    onColumnHeaderDragStart: columnOps.onColumnHeaderDragStart,
    hideColumn: columnOps.hideColumn,
    restoreHiddenColumn: columnOps.restoreHiddenColumn,
    insertRowBelowIndex,
    insertRowBelowActive,
    insertRowAfter,
    duplicateRowAt,
    duplicateRecord,
    deleteRecords: deleteRowsBySnapshots,
    deleteRowAt,
    deleteRowsBySnapshots,
    deleteSelectedRows,
    restoreLastDeletedRows,
    reorderRowsByIndices,
    onRowDragHandleMouseDown,
  };
}

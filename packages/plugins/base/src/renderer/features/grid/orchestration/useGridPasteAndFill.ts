import type { JsonValue } from '@app/schemas';
import type {
  BaseGridCellInput,
  BaseRowQuery,
  BaseRowWindowSource,
  BaseSort,
  BaseView,
  BaseWindowRow,
} from '@plugin/base/shared';
import { computed, onBeforeUnmount, shallowRef, type ComputedRef, type Ref } from 'vue';
import type { GridCellEditorRegistry } from '../definitions/cellEditorRegistry';
import {
  defaultGridMessageTranslate,
  formatGridMessage,
  resolveGridText,
  type GridTranslateFn,
} from '../definitions/gridMessages';
import type { BaseGridColumn } from '../definitions/gridTypes';
import { isStructuredColumnType } from '../functions/cellValueParsing';
import {
  DEFAULT_GRID_PASTE_LIMITS,
  computeFillPreviewBounds,
  expandPasteMatrixToTarget,
  parseClipboardGrid,
  planBatchCellChanges,
  planClearSelectionChanges,
  planFillCellChanges,
  type GridBatchCellIssue,
  type GridBatchCellIssueCode,
  type GridBatchPlanResult,
  type GridFillPreview,
  type GridPasteLimits,
  type GridRectBounds,
} from '../functions/gridPasteAndFill';
import type { GridCellAddress, GridNormalizedBounds } from '../functions/gridSelection';

const PASTE_FETCH_CHUNK_ROWS = 200;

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
  readonly limits?: GridPasteLimits;
  readonly translate?: Ref<GridTranslateFn>;
}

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
 * 编排剪贴板粘贴、填充柄拖拽与选区清空：补齐跨窗口目标可见行、执行前置校验、
 * 经 `source.operations.writeCells` 原子落库，失败时逐格标注非回滚的真正问题格。
 */
export function useGridPasteAndFill(options: GridPasteAndFillOptions) {
  const limits = options.limits ?? DEFAULT_GRID_PASTE_LIMITS;
  const getTranslate = (): GridTranslateFn =>
    options.translate?.value ?? defaultGridMessageTranslate;
  const state = shallowRef<GridPasteAndFillState>({
    busy: false,
    summaryMessage: null,
    issues: [],
  });
  const fillPreview = shallowRef<GridFillPreview | null>(null);

  let activeFillSource: GridRectBounds | null = null;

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

  function isCellInFillPreview(rowIndex: number, columnIndex: number): boolean {
    const preview = fillPreview.value;
    if (!preview) return false;
    const { startRow, endRow, startCol, endCol } = preview.targetBounds;
    return (
      rowIndex >= startRow &&
      rowIndex <= endRow &&
      columnIndex >= startCol &&
      columnIndex <= endCol
    );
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

      const page = await options.source.value.readWindow({
        ...query,
        columnIds,
        window: { kind: 'range', start: cursor, limit: chunkLen },
      });
      for (let i = 0; i < page.rows.length; i += 1) {
        rowsByIndex.set(cursor + i, page.rows[i]);
      }
    }

    return rowsByIndex;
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
        // 后端原子回滚会在未出错格上填 rolled_back，界面只标真正触发失败的格。
        const directFailures = receipt.cells.filter(item => item.code !== 'rolled_back');
        const failingEntries = directFailures.length > 0 ? directFailures : receipt.cells;
        const hasRolledBackCells = receipt.cells.some(item => item.code === 'rolled_back');
        const isWholeBatchRollback = hasRolledBackCells || rowIndexByRowId.size > 1;
        const isClaimedTaskRejection =
          receipt.code === 'user_interface_required' ||
          failingEntries.some(item => item.code === 'user_interface_required');
        const resolvedMessage = resolveGridText(translate, receipt.message);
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
          rowIndex: rowIndexByRowId.get(item.rowId) ?? input.targetBounds.startRow,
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
        return false;
      }

      const writtenColIds = new Set<string>();
      for (const item of receipt.result) {
        options.applyConfirmedCellWrite(item.rowId, item.columnId, item.value, item.version);
        writtenColIds.add(item.columnId);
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

  async function executeBatchWrite(input: {
    readonly targetBounds: GridRectBounds;
    readonly matrix: readonly (readonly string[])[];
    readonly selectAfterSuccess: GridRectBounds;
  }): Promise<boolean> {
    const translate = getTranslate();
    return executeBatchPlan({
      targetBounds: input.targetBounds,
      selectAfterSuccess: input.selectAfterSuccess,
      buildPlan: getRow =>
        planBatchCellChanges({
          targetBounds: input.targetBounds,
          matrix: input.matrix,
          visibleRowCount: options.rowCount.value,
          visibleColumns: options.resolvedColumns.value,
          registry: options.editorRegistry.value,
          getRow,
          limits,
          translate,
        }),
    });
  }

  async function clearBounds(bounds: GridRectBounds): Promise<boolean> {
    const translate = getTranslate();
    return executeBatchPlan({
      targetBounds: bounds,
      selectAfterSuccess: bounds,
      buildPlan: getRow =>
        planClearSelectionChanges({
          targetBounds: bounds,
          visibleRowCount: options.rowCount.value,
          visibleColumns: options.resolvedColumns.value,
          getRow,
          limits,
          translate,
        }),
    });
  }

  async function clearSelection(): Promise<boolean> {
    const bounds = options.selectionBounds.value;
    if (!bounds || options.rowCount.value <= 0) return false;
    return clearBounds({
      startRow: bounds.startRow,
      endRow: bounds.endRow,
      startCol: bounds.startCol,
      endCol: bounds.endCol,
    });
  }

  async function pasteClipboardData(input: {
    readonly html?: string;
    readonly text?: string;
  }): Promise<boolean> {
    const parsed = parseClipboardGrid(input);
    const expanded = expandPasteMatrixToTarget({
      matrix: parsed,
      selectionBounds: options.selectionBounds.value,
      activeCell: options.activeCell.value,
    });
    if (!expanded) return false;

    return executeBatchWrite({
      targetBounds: expanded.targetBounds,
      matrix: expanded.expandedMatrix,
      selectAfterSuccess: expanded.targetBounds,
    });
  }

  function handleNativePasteEvent(event: ClipboardEvent): void {
    const html = event.clipboardData?.getData('text/html') ?? '';
    const text = event.clipboardData?.getData('text/plain') ?? '';
    if (!html && !text) return;
    event.preventDefault();
    void pasteClipboardData({ html, text });
  }

  async function commitFillPreview(preview: GridFillPreview): Promise<boolean> {
    const visibleColumns = options.resolvedColumns.value;
    const sourceColumnIds: string[] = [];
    for (let c = preview.sourceBounds.startCol; c <= preview.sourceBounds.endCol; c += 1) {
      const col = visibleColumns[c];
      if (col) sourceColumnIds.push(col.id);
    }

    const sourceRows = await ensureVisibleRowsLoaded(
      preview.sourceBounds.startRow,
      preview.sourceBounds.endRow,
      sourceColumnIds
    );
    const translate = getTranslate();

    return executeBatchPlan({
      targetBounds: preview.targetBounds,
      selectAfterSuccess: preview.fullBounds,
      buildPlan: getTargetRow =>
        planFillCellChanges({
          sourceBounds: preview.sourceBounds,
          targetBounds: preview.targetBounds,
          visibleRowCount: options.rowCount.value,
          visibleColumns,
          registry: options.editorRegistry.value,
          getSourceRow: index => sourceRows.get(index) ?? options.getCachedRow(index),
          getTargetRow,
          limits,
          translate,
        }),
    });
  }

  function resolvePointerCell(event: MouseEvent): { rowIndex: number; colIndex: number } | null {
    const hitEl =
      (event.target instanceof Element
        ? event.target.closest<HTMLElement>('.base-grid__cell[data-column-id]')
        : null) ??
      (typeof document !== 'undefined'
        ? document
            .elementFromPoint(event.clientX, event.clientY)
            ?.closest<HTMLElement>('.base-grid__cell[data-column-id]') ?? null
        : null);
    if (!hitEl) return null;
    const rowIndex = Number(hitEl.dataset.rowIndex);
    const columnId = hitEl.dataset.columnId;
    if (!Number.isSafeInteger(rowIndex) || !columnId) return null;
    const colIndex = options.columnIndexById.value.get(columnId);
    if (colIndex === undefined) return null;
    return { rowIndex, colIndex };
  }

  function onFillMouseMove(event: MouseEvent): void {
    if (!activeFillSource) return;
    const cell = resolvePointerCell(event);
    if (!cell) return;
    fillPreview.value = computeFillPreviewBounds(activeFillSource, cell.rowIndex, cell.colIndex);
  }

  function cleanupFillListeners(): void {
    if (typeof window !== 'undefined') {
      window.removeEventListener('mousemove', onFillMouseMove);
      window.removeEventListener('mouseup', onFillMouseUp);
    }
  }

  function onFillMouseUp(): void {
    cleanupFillListeners();
    const preview = fillPreview.value;
    activeFillSource = null;
    fillPreview.value = null;
    if (preview) {
      void commitFillPreview(preview);
    }
  }

  function onFillHandleMouseDown(event: MouseEvent): void {
    if (event.button !== 0) return;
    const bounds = options.selectionBounds.value;
    if (!bounds) return;
    activeFillSource = {
      startRow: bounds.startRow,
      endRow: bounds.endRow,
      startCol: bounds.startCol,
      endCol: bounds.endCol,
    };
    fillPreview.value = null;
    if (typeof window !== 'undefined') {
      window.addEventListener('mousemove', onFillMouseMove);
      window.addEventListener('mouseup', onFillMouseUp);
    }
  }

  async function fillToCell(targetRowIndex: number, targetColumnIndex: number): Promise<boolean> {
    const bounds = options.selectionBounds.value;
    if (!bounds) return false;
    const preview = computeFillPreviewBounds(
      {
        startRow: bounds.startRow,
        endRow: bounds.endRow,
        startCol: bounds.startCol,
        endCol: bounds.endCol,
      },
      targetRowIndex,
      targetColumnIndex
    );
    if (!preview) return false;
    return commitFillPreview(preview);
  }

  onBeforeUnmount(() => {
    cleanupFillListeners();
    activeFillSource = null;
    fillPreview.value = null;
  });

  return {
    state,
    fillPreview,
    hasIssues,
    clearIssues,
    getCellIssue,
    isCellInFillPreview,
    executeBatchWrite,
    clearBounds,
    clearSelection,
    pasteClipboardData,
    handleNativePasteEvent,
    onFillHandleMouseDown,
    fillToCell,
  };
}

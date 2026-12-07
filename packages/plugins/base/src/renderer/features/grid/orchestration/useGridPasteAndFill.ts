import type { JsonValue } from '@app/schemas';
import type {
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
import type {
  BaseGridMutationPort,
  GridBatchCellIssue,
} from '../definitions/gridMutationPort';
import type { BaseGridColumn } from '../definitions/gridTypes';
import {
  DEFAULT_GRID_PASTE_LIMITS,
  buildFillTargetMatrix,
  computeFillPreviewBounds,
  expandPasteMatrixToTarget,
  parseClipboardGrid,
  planBatchCellChanges,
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
  readonly mutationPort: Ref<BaseGridMutationPort | undefined>;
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
  readonly limits?: GridPasteLimits;
  readonly translate?: Ref<GridTranslateFn>;
}

function buildIssueKeyByIndex(rowIndex: number, columnId: string): string {
  return `idx:${rowIndex}:${columnId}`;
}

function buildIssueKeyById(rowId: string, columnId: string): string {
  return `id:${rowId}:${columnId}`;
}

/**
 * 编排剪贴板粘贴与填充柄拖拽：补齐跨窗口目标可见行、执行整批原子校验、经窄端口落库，
 * 失败时整批不写并逐格标注错误原因。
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

  async function executeBatchWrite(input: {
    readonly origin: 'paste' | 'fill';
    readonly targetBounds: GridRectBounds;
    readonly matrix: readonly (readonly string[])[];
    readonly selectAfterSuccess: GridRectBounds;
  }): Promise<boolean> {
    const port = options.mutationPort.value;
    const translate = getTranslate();
    if (!port?.writeCellBatch) {
      state.value = {
        busy: false,
        summaryMessage: formatGridMessage(translate, 'base.grid.batch.writeUnavailable'),
        issues: [],
      };
      return false;
    }

    const rowCount = input.matrix.length;
    const colCount = rowCount > 0 ? input.matrix[0].length : 0;
    if (rowCount > limits.maxRows || rowCount * colCount > limits.maxCells) {
      const rejected = planBatchCellChanges({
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
      const plan = planBatchCellChanges({
        targetBounds: input.targetBounds,
        matrix: input.matrix,
        visibleRowCount: options.rowCount.value,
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

      const result = await port.writeCellBatch({
        containerId: options.containerId.value,
        origin: input.origin,
        changes: plan.changes,
      });

      if (!result.ok) {
        state.value = {
          busy: false,
          summaryMessage: result.message,
          issues: result.issues,
        };
        revealFirstIssue(result.issues);
        return false;
      }

      const valueByKey = new Map<string, JsonValue>();
      for (const change of plan.changes) {
        valueByKey.set(`${change.rowId}:${change.columnId}`, change.value);
      }
      for (const receipt of result.receipts) {
        const value = valueByKey.get(`${receipt.rowId}:${receipt.columnId}`);
        if (value !== undefined) {
          options.applyConfirmedCellWrite(receipt.rowId, receipt.columnId, value, receipt.version);
        }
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
      origin: 'paste',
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
    const fillMatrix = buildFillTargetMatrix({
      sourceBounds: preview.sourceBounds,
      targetBounds: preview.targetBounds,
      visibleColumns,
      registry: options.editorRegistry.value,
      getRow: index => sourceRows.get(index) ?? options.getCachedRow(index),
    });

    return executeBatchWrite({
      origin: 'fill',
      targetBounds: preview.targetBounds,
      matrix: fillMatrix,
      selectAfterSuccess: preview.fullBounds,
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
    pasteClipboardData,
    handleNativePasteEvent,
    onFillHandleMouseDown,
    fillToCell,
  };
}

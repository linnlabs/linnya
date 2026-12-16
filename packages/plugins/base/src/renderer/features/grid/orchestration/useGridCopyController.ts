import { readGridRange, type GridRecordAddress } from '../functions/readGridRange';
import type {
  BaseRowQuery,
  BaseRowWindowSource,
  BaseSort,
  BaseView,
  BaseWindowRow,
} from '@plugin/base/shared';
import { onScopeDispose, shallowRef, type ComputedRef, type Ref } from 'vue';
import type { GridCellEditorRegistry } from '../definitions/cellEditorRegistry';
import {
  defaultGridMessageTranslate,
  formatGridMessage,
  resolveGridText,
  type GridTranslateFn,
} from '../definitions/gridMessages';
import type { BaseGridColumn } from '../definitions/gridTypes';
import { resolveCellEditorRegistration } from '../functions/cellEditors';
import {
  COPY_FETCH_CHUNK_ROWS,
  DEFAULT_GRID_COPY_LIMITS,
  formatCellCopyText,
  serializeClipboardMatrix,
  validateCopyRange,
  type GridClipboardCell,
  type GridClipboardPayload,
  type GridClipboardWriter,
  type GridCopyLimits,
} from '../functions/gridClipboard';
import type { GridNormalizedBounds } from '../functions/gridSelection';

export interface GridCopyState {
  readonly active: boolean;
  readonly loadedRows: number;
  readonly totalRows: number;
  readonly errorMessage: string | null;
}

export interface GridCopyControllerOptions {
  readonly source: Ref<BaseRowWindowSource>;
  readonly containerId: Ref<string>;
  readonly filter: Ref<BaseView['filter'] | undefined>;
  readonly sorts: Ref<readonly BaseSort[]>;
  readonly resolvedColumns: ComputedRef<readonly BaseGridColumn[]>;
  readonly editorRegistry: Ref<GridCellEditorRegistry>;
  readonly selectionBounds: ComputedRef<GridNormalizedBounds | null>;
  readonly locateRow?: (index: number) => GridRecordAddress | undefined;
  readonly getCachedRow: (rowIndex: number) => BaseWindowRow | undefined;
  readonly isRangeLoaded: (first: number, last: number, columnIds?: readonly string[]) => boolean;
  readonly clipboardWriter?: Ref<GridClipboardWriter | undefined>;
  readonly limits?: GridCopyLimits;
  readonly translate?: Ref<GridTranslateFn>;
}

async function writeToSystemClipboard(
  payload: GridClipboardPayload,
  translate: GridTranslateFn
): Promise<void> {
  if (typeof navigator === 'undefined' || !navigator.clipboard) {
    throw new Error(formatGridMessage(translate, 'base.grid.copy.clipboardUnavailable'));
  }
  if (typeof ClipboardItem !== 'undefined' && typeof navigator.clipboard.write === 'function') {
    const item = new ClipboardItem({
      'text/plain': new Blob([payload.text], { type: 'text/plain' }),
      'text/html': new Blob([payload.html], { type: 'text/html' }),
    });
    await navigator.clipboard.write([item]);
    return;
  }
  if (typeof navigator.clipboard.writeText === 'function') {
    await navigator.clipboard.writeText(payload.text);
    return;
  }
  throw new Error(formatGridMessage(translate, 'base.grid.copy.clipboardUnavailable'));
}

function createIdleCopyState(): GridCopyState {
  return {
    active: false,
    loadedRows: 0,
    totalRows: 0,
    errorMessage: null,
  };
}

/**
 * 编排网格选区复制：已缓存区间同步生成 TSV 与 HTML；跨窗口选区按块拉齐未加载行并暴露进度与取消能力。
 */
export function useGridCopyController(options: GridCopyControllerOptions) {
  const state = shallowRef<GridCopyState>(createIdleCopyState());
  const limits = options.limits ?? DEFAULT_GRID_COPY_LIMITS;
  const getTranslate = (): GridTranslateFn =>
    options.translate?.value ?? defaultGridMessageTranslate;
  let activeJobId = 0;

  function cancelCopy(): void {
    activeJobId += 1;
    state.value = createIdleCopyState();
  }

  function dismissError(): void {
    if (state.value.active) return;
    state.value = createIdleCopyState();
  }

  function buildPayloadFromRows(
    rows: readonly (BaseWindowRow | undefined)[],
    selectedColumns: readonly BaseGridColumn[]
  ): GridClipboardPayload {
    const registry = options.editorRegistry.value;
    const translate = getTranslate();
    const registrations = selectedColumns.map(col =>
      resolveCellEditorRegistration(registry, col.type)
    );
    const matrix: GridClipboardCell[][] = rows.map(row =>
      selectedColumns.map((col, idx) => {
        const reg = registrations[idx];
        const value = row?.cells[col.id];
        const presentationText = row?.presentation?.[col.id]?.text;
        const formatted = formatCellCopyText(reg, value, {
          column: col,
          presentationText,
          translate,
        });
        return {
          rawText: formatted,
          isNumericValue: reg.numeric && typeof value === 'number',
        };
      })
    );
    return serializeClipboardMatrix(matrix);
  }

  async function deliverPayload(payload: GridClipboardPayload): Promise<void> {
    const customWriter = options.clipboardWriter?.value;
    if (customWriter) {
      await customWriter(payload);
      return;
    }
    await writeToSystemClipboard(payload, getTranslate());
  }

  function resolveCopySelectionContext() {
    const bounds = options.selectionBounds.value;
    if (!bounds) return null;
    const allCols = options.resolvedColumns.value;
    const selectedColumns = allCols.slice(bounds.startCol, bounds.endCol + 1);
    if (selectedColumns.length === 0) return null;

    const validation = validateCopyRange(bounds, limits, getTranslate());
    if (!validation.ok) {
      activeJobId += 1;
      state.value = {
        active: false,
        loadedRows: 0,
        totalRows: validation.rowCount,
        errorMessage: validation.message,
      };
      return null;
    }

    return {
      bounds,
      selectedColumns,
      columnIds: selectedColumns.map(col => col.id),
      totalRows: validation.rowCount,
    };
  }

  function tryBuildCachedPayload(
    bounds: GridNormalizedBounds,
    selectedColumns: readonly BaseGridColumn[],
    columnIds: readonly string[]
  ): GridClipboardPayload | null {
    if (!options.isRangeLoaded(bounds.startRow, bounds.endRow, columnIds)) {
      return null;
    }
    const rows: (BaseWindowRow | undefined)[] = [];
    for (let rowIndex = bounds.startRow; rowIndex <= bounds.endRow; rowIndex += 1) {
      const row = options.getCachedRow(rowIndex);
      if (!row) return null;
      rows.push(row);
    }
    return buildPayloadFromRows(rows, selectedColumns);
  }

  async function fetchAndWriteSelection(
    bounds: GridNormalizedBounds,
    selectedColumns: readonly BaseGridColumn[],
    columnIds: readonly string[],
    totalRows: number
  ): Promise<GridClipboardPayload | null> {
    const jobId = ++activeJobId;
    const source = options.source.value;
    const query: BaseRowQuery = {
      containerId: options.containerId.value,
      ...(options.filter.value ? { filter: options.filter.value } : {}),
      sorts: options.sorts.value,
    };

    const collected: (BaseWindowRow | undefined)[] = new Array<BaseWindowRow | undefined>(totalRows);
    let loadedRows = 0;

    state.value = {
      active: true,
      loadedRows: 0,
      totalRows,
      errorMessage: null,
    };

    try {
      for (let start = bounds.startRow; start <= bounds.endRow; start += COPY_FETCH_CHUNK_ROWS) {
        if (jobId !== activeJobId) return null;
        const end = Math.min(bounds.endRow, start + COPY_FETCH_CHUNK_ROWS - 1);
        const chunkLen = end - start + 1;

        if (options.isRangeLoaded(start, end, columnIds)) {
          for (let i = 0; i < chunkLen; i += 1) {
            collected[start - bounds.startRow + i] = options.getCachedRow(start + i);
          }
          loadedRows += chunkLen;
          state.value = { active: true, loadedRows, totalRows, errorMessage: null };
          continue;
        }

        const rows = await readGridRange(source, query, columnIds, start, chunkLen, options.locateRow);
        if (jobId !== activeJobId) return null;

        for (let i = 0; i < chunkLen; i += 1) {
          collected[start - bounds.startRow + i] = rows[i];
        }
        loadedRows += chunkLen;
        state.value = { active: true, loadedRows, totalRows, errorMessage: null };
      }

      if (jobId !== activeJobId) return null;
      const payload = buildPayloadFromRows(collected, selectedColumns);
      await deliverPayload(payload);
      if (jobId !== activeJobId) return null;

      // 复制完成后立即收起进度条，不留常驻成功横幅。
      state.value = createIdleCopyState();
      return payload;
    } catch (error) {
      if (jobId !== activeJobId) return null;
      const translate = getTranslate();
      state.value = {
        active: false,
        loadedRows,
        totalRows,
        errorMessage:
          error instanceof Error
            ? resolveGridText(translate, error.message)
            : formatGridMessage(translate, 'base.grid.copy.failed'),
      };
      return null;
    }
  }

  async function copySelection(): Promise<GridClipboardPayload | null> {
    const context = resolveCopySelectionContext();
    if (!context) return null;

    const cachedPayload = tryBuildCachedPayload(
      context.bounds,
      context.selectedColumns,
      context.columnIds
    );
    if (cachedPayload) {
      const jobId = ++activeJobId;
      state.value = createIdleCopyState();
      try {
        await deliverPayload(cachedPayload);
        return jobId === activeJobId ? cachedPayload : null;
      } catch (error) {
        if (jobId === activeJobId) {
          const translate = getTranslate();
          state.value = {
            active: false,
            loadedRows: context.totalRows,
            totalRows: context.totalRows,
            errorMessage:
              error instanceof Error
                ? resolveGridText(translate, error.message)
                : formatGridMessage(translate, 'base.grid.copy.writeFailed'),
          };
        }
        return null;
      }
    }

    return fetchAndWriteSelection(
      context.bounds,
      context.selectedColumns,
      context.columnIds,
      context.totalRows
    );
  }

  function handleNativeCopyEvent(event: ClipboardEvent): Promise<boolean> {
    const context = resolveCopySelectionContext();
    if (!context) {
      if (state.value.errorMessage) {
        event.preventDefault();
      }
      return Promise.resolve(false);
    }

    const cachedPayload = tryBuildCachedPayload(
      context.bounds,
      context.selectedColumns,
      context.columnIds
    );
    if (cachedPayload && event.clipboardData) {
      event.preventDefault();
      event.clipboardData.setData('text/plain', cachedPayload.text);
      event.clipboardData.setData('text/html', cachedPayload.html);
      const customWriter = options.clipboardWriter?.value;
      if (customWriter) {
        void customWriter(cachedPayload);
      }
      state.value = createIdleCopyState();
      return Promise.resolve(true);
    }

    // 选区包含未加载行时阻止默认空复制，改为按块拉齐后写入剪贴板。
    event.preventDefault();
    return fetchAndWriteSelection(
      context.bounds,
      context.selectedColumns,
      context.columnIds,
      context.totalRows
    ).then(payload => payload !== null);
  }

  async function copyRows(
    rows: readonly BaseWindowRow[],
    selectedColumns: readonly BaseGridColumn[] = options.resolvedColumns.value
  ): Promise<GridClipboardPayload | null> {
    if (rows.length === 0 || selectedColumns.length === 0) return null;
    const payload = buildPayloadFromRows(rows, selectedColumns);
    try {
      await deliverPayload(payload);
      state.value = createIdleCopyState();
      return payload;
    } catch (error) {
      state.value = {
        active: false,
        loadedRows: rows.length,
        totalRows: rows.length,
        errorMessage:
          error instanceof Error
            ? resolveGridText(getTranslate(), error.message)
            : formatGridMessage(getTranslate(), 'base.grid.copy.clipboardUnavailable'),
      };
      return null;
    }
  }

  onScopeDispose(() => {
    activeJobId += 1;
  });

  return {
    state,
    copySelection,
    copyRows,
    handleNativeCopyEvent,
    cancelCopy,
    dismissError,
  };
}

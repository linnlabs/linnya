import type { JsonValue } from '@app/schemas';
import type { BaseWindowRow } from '@plugin/base/shared';
import { shallowRef, type Ref } from 'vue';
import {
  defaultGridMessageTranslate,
  formatGridMessage,
  resolveGridText,
  type GridTranslateFn,
} from '../definitions/gridMessages';
import type { BaseGridColumn, BaseGridTableSource } from '../definitions/gridTypes';
import { appendAssetsToValue, parseAssetsValue } from '../functions/cellValueParsing';
import {
  extractImageFilesFromDataTransfer,
  hasImageFilesInDataTransfer,
} from '../functions/gridImageFiles';

export function useGridImageDrop(options: {
  table: Ref<BaseGridTableSource>;
  translate?: Ref<GridTranslateFn>;
  columnById: Ref<ReadonlyMap<string, BaseGridColumn>>;
  getRow: (index: number) => BaseWindowRow | undefined;
  writeCell: (index: number, columnId: string, value: JsonValue) => Promise<boolean>;
}) {
  const imageDropTarget = shallowRef<{
    readonly rowIndex: number;
    readonly columnId: string;
  } | null>(null);
  const imageUploadNotice = shallowRef<string | null>(null);

  function clearImageUploadNotice(): void {
    imageUploadNotice.value = null;
  }

  function resolveEditableImageCellFromEvent(
    event: DragEvent
  ): { readonly rowIndex: number; readonly column: BaseGridColumn } | null {
    const target = event.target;
    if (!(target instanceof HTMLElement)) return null;
    const cellEl = target.closest<HTMLElement>('.base-grid__cell[data-row-index][data-column-id]');
    if (!cellEl) return null;
    const rawRowIdx = cellEl.getAttribute('data-row-index');
    const columnId = cellEl.getAttribute('data-column-id');
    if (rawRowIdx === null || !columnId) return null;
    const rowIndex = Number(rawRowIdx);
    if (!Number.isSafeInteger(rowIndex) || rowIndex < 0) return null;
    const column = options.columnById.value.get(columnId);
    if (!column || column.type !== 'image' || column.readonly) return null;
    return { rowIndex, column };
  }

  async function uploadImagesToCell(
    rowIndex: number,
    column: BaseGridColumn,
    files: readonly File[]
  ): Promise<boolean> {
    if (column.type !== 'image' || column.readonly || files.length === 0) return false;
    const translate = options.translate?.value ?? defaultGridMessageTranslate;
    const uploader = options.table.value.uploadImageFiles;
    if (!uploader) {
      imageUploadNotice.value = formatGridMessage(translate, 'base.grid.image.uploadUnavailable');
      return false;
    }
    const row = options.getRow(rowIndex);
    if (!row) return false;
    try {
      const uploadedIds = await uploader({
        containerId: options.table.value.containerId,
        rowId: row.rowId,
        columnId: column.id,
        files,
      });
      if (!uploadedIds || uploadedIds.length === 0) return false;
      const nextValue = appendAssetsToValue(parseAssetsValue(row.cells[column.id]), uploadedIds);
      if (nextValue === null) return false;
      const ok = await options.writeCell(rowIndex, column.id, nextValue);
      if (ok) {
        imageUploadNotice.value = null;
      }
      return ok;
    } catch (error) {
      imageUploadNotice.value = formatGridMessage(translate, 'base.grid.image.uploadFailed', {
        reason: error instanceof Error ? resolveGridText(translate, error.message) : String(error),
      });
      return false;
    }
  }

  function onBodyDragOver(event: DragEvent): void {
    const cell = resolveEditableImageCellFromEvent(event);
    if (!cell || !hasImageFilesInDataTransfer(event.dataTransfer)) {
      if (imageDropTarget.value) imageDropTarget.value = null;
      return;
    }
    event.preventDefault();
    if (event.dataTransfer) {
      event.dataTransfer.dropEffect = 'copy';
    }
    const cur = imageDropTarget.value;
    if (!cur || cur.rowIndex !== cell.rowIndex || cur.columnId !== cell.column.id) {
      imageDropTarget.value = { rowIndex: cell.rowIndex, columnId: cell.column.id };
    }
  }

  function onBodyDragLeave(event: DragEvent): void {
    const current = event.currentTarget;
    const related = event.relatedTarget;
    if (current instanceof HTMLElement && related instanceof Node && current.contains(related)) {
      return;
    }
    imageDropTarget.value = null;
  }

  function onBodyDrop(event: DragEvent): void {
    const cell = resolveEditableImageCellFromEvent(event);
    imageDropTarget.value = null;
    if (!cell) return;
    const files = extractImageFilesFromDataTransfer(event.dataTransfer);
    if (files.length === 0) return;
    event.preventDefault();
    void uploadImagesToCell(cell.rowIndex, cell.column, files);
  }

  function isCellImageDropTarget(rowIndex: number, columnId: string): boolean {
    const target = imageDropTarget.value;
    return Boolean(target && target.rowIndex === rowIndex && target.columnId === columnId);
  }

  return {
    imageUploadNotice,
    clearImageUploadNotice,
    uploadImagesToCell,
    onBodyDragOver,
    onBodyDragLeave,
    onBodyDrop,
    isCellImageDropTarget,
  };
}

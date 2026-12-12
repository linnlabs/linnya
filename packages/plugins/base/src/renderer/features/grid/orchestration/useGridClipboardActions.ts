import { computed } from 'vue';
import type { BaseGridColumn } from '../definitions/gridTypes';
import { extractImageFilesFromDataTransfer } from '../functions/gridImageFiles';
import type { useGridColumnLayout } from './useGridColumnLayout';
import type { useGridCopyController } from './useGridCopyController';
import type { useGridEditController } from './useGridEditController';
import type { useGridPasteAndFill } from './useGridPasteAndFill';
import type { useGridSelectionAndKeyboard } from './useGridSelectionAndKeyboard';

export function useGridClipboardActions(deps: {
  editController: Pick<ReturnType<typeof useGridEditController>, 'session'>;
  selectionAndKeyboard: Pick<
    ReturnType<typeof useGridSelectionAndKeyboard>,
    'selectionBounds' | 'selectionState'
  >;
  copyController: Pick<
    ReturnType<typeof useGridCopyController>,
    'copySelection' | 'handleNativeCopyEvent'
  >;
  pasteAndFill: Pick<
    ReturnType<typeof useGridPasteAndFill>,
    'clearBounds' | 'handleNativePasteEvent' | 'fillPreview'
  >;
  columnLayout: Pick<ReturnType<typeof useGridColumnLayout>, 'columnById'>;
  uploadImagesToCell: (
    index: number,
    column: BaseGridColumn,
    files: readonly File[]
  ) => Promise<boolean>;
  /** 文件列粘贴从文件管理器复制的文件；返回 true 表示已接手。 */
  pasteFilesIntoCell: (event: ClipboardEvent, rowIndex: number, column: BaseGridColumn) => boolean;
}) {
  function isEditingDomInput(): boolean {
    const activeEl = typeof document !== 'undefined' ? document.activeElement : null;
    return Boolean(
      deps.editController.session.value &&
        (activeEl instanceof HTMLInputElement || activeEl instanceof HTMLTextAreaElement)
    );
  }

  async function cutSelection(): Promise<boolean> {
    const bounds = deps.selectionAndKeyboard.selectionBounds.value;
    if (!bounds) return false;
    const targetBounds = {
      startRow: bounds.startRow,
      endRow: bounds.endRow,
      startCol: bounds.startCol,
      endCol: bounds.endCol,
    };
    // 剪切必须先成功写入剪贴板，再经同一条 writeCells 批次清格；复制失败或取消时不得清空原值。
    const copied = await deps.copyController.copySelection();
    if (!copied) return false;
    return deps.pasteAndFill.clearBounds(targetBounds);
  }

  function onViewportCopy(event: ClipboardEvent): void {
    if (isEditingDomInput()) return;
    void deps.copyController.handleNativeCopyEvent(event);
  }

  function onViewportCut(event: ClipboardEvent): void {
    if (isEditingDomInput()) return;
    const bounds = deps.selectionAndKeyboard.selectionBounds.value;
    if (!bounds) return;
    const targetBounds = {
      startRow: bounds.startRow,
      endRow: bounds.endRow,
      startCol: bounds.startCol,
      endCol: bounds.endCol,
    };
    void deps.copyController.handleNativeCopyEvent(event).then(copied => {
      if (copied) void deps.pasteAndFill.clearBounds(targetBounds);
    });
  }

  function onViewportPaste(event: ClipboardEvent): void {
    if (isEditingDomInput()) return;
    const active = deps.selectionAndKeyboard.selectionState.value.active;
    if (active) {
      const activeCol = deps.columnLayout.columnById.value.get(active.columnId);
      if (activeCol && deps.pasteFilesIntoCell(event, active.rowIndex, activeCol)) return;
      if (activeCol && activeCol.type === 'image' && !activeCol.readonly) {
        const imageFiles = extractImageFilesFromDataTransfer(event.clipboardData);
        if (imageFiles.length > 0) {
          event.preventDefault();
          void deps.uploadImagesToCell(active.rowIndex, activeCol, imageFiles);
          return;
        }
      }
    }
    deps.pasteAndFill.handleNativePasteEvent(event);
  }

  const fillPreviewBounds = computed(
    () => deps.pasteAndFill.fillPreview.value?.targetBounds ?? null
  );

  function isFillHandleCell(rowIndex: number, columnIndex: number): boolean {
    if (deps.editController.session.value) return false;
    const bounds = deps.selectionAndKeyboard.selectionBounds.value;
    if (!bounds) return false;
    return bounds.endRow === rowIndex && bounds.endCol === columnIndex;
  }

  return {
    cutSelection,
    onViewportCopy,
    onViewportCut,
    onViewportPaste,
    fillPreviewBounds,
    isFillHandleCell,
  };
}

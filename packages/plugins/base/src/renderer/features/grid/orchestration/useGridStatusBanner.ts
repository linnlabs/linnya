import { computed } from 'vue';
import { createFileLinkText, useFileLinksRuntime } from '../../fileLinks';
import type { GridTranslateFn } from '../definitions/gridMessages';
import { resolveGridStatusBanner } from '../functions/gridStatusBanner';
import type { useGridRuntime } from './useGridRuntime';

export function useGridStatusBanner(
  grid: Pick<
    ReturnType<typeof useGridRuntime>,
    | 'selectionState'
    | 'getCellIssue'
    | 'imageUploadNotice'
    | 'statistics'
    | 'rowSelection'
    | 'structureOps'
    | 'copyController'
    | 'pasteAndFill'
    | 'clearImageUploadNotice'
    | 'editController'
    | 'columnMenu'
    | 'undoHistory'
  >,
  translate: () => GridTranslateFn
) {
  const {
    selectionState,
    getCellIssue,
    imageUploadNotice,
    statistics,
    rowSelection,
    structureOps,
    copyController,
    pasteAndFill,
    clearImageUploadNotice,
    editController,
    columnMenu,
    undoHistory,
  } = grid;
  const fileLinks = useFileLinksRuntime();
  const filePending = computed(() => {
    const pending = fileLinks.pendingBanner.value;
    if (!pending) return null;
    const text = createFileLinkText(translate(), fileLinks.platform);
    return {
      text: text('base.file.pending.banner', { column: pending.label, count: pending.count }),
      confirmLabel: text('base.file.pending.confirm'),
      onConfirm: () => fileLinks.confirmColumn(pending.columnId),
      dismissLabel: text('base.file.pending.dismiss'),
      onDismiss: () => fileLinks.dismissPendingBanner(pending.columnId),
    };
  });
  const activeCellIssueMessage = computed(() => {
    const active = selectionState.value.active;
    if (!active) return null;
    return getCellIssue(active.rowIndex, active.rowId, active.columnId)?.message ?? null;
  });

  const statusBanner = computed(() => {
    const resolvedStructure = imageUploadNotice.value
      ? { text: imageUploadNotice.value, isError: true }
      : statistics.notice.value
        ? { text: statistics.notice.value, isError: true }
        : rowSelection.noticeMessage.value
          ? { text: rowSelection.noticeMessage.value, isError: false }
          : structureOps.noticeMessage.value
            ? { text: structureOps.noticeMessage.value, isError: structureOps.noticeIsError.value }
            : null;
    return resolveGridStatusBanner({
      translate: translate(),
      copyState: copyController.state.value,
      cancelCopy: copyController.cancelCopy,
      dismissCopyError: copyController.dismissError,
      pasteState: pasteAndFill.state.value,
      clearPasteIssues: pasteAndFill.clearIssues,
      activeCellIssueMessage: activeCellIssueMessage.value,
      structureNotice: resolvedStructure?.text ?? null,
      structureNoticeIsError: resolvedStructure?.isError,
      clearStructureNotice: () => {
        clearImageUploadNotice();
        statistics.clearNotice();
        rowSelection.clearNotice();
        structureOps.clearNotice();
      },
      editTransientError: editController.transientError.value,
      clearEditTransientError: editController.clearTransientError,
      columnNotice: columnMenu.notice.value,
      clearColumnNotice: columnMenu.clearNotice,
      undoNotice: undoHistory.notice.value,
      undoNoticeIsError: undoHistory.noticeIsError.value,
      clearUndoNotice: undoHistory.clearNotice,
      deletePrompt: undoHistory.deletePrompt.value,
      undoDeletePrompt: () => void undoHistory.undoDeletePrompt(),
      clearDeletePrompt: undoHistory.clearDeletePrompt,
      fileNotice: fileLinks.notice.value,
      clearFileNotice: fileLinks.clearNotice,
      filePending: filePending.value,
    });
  });

  return statusBanner;
}

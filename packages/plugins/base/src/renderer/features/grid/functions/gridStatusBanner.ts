import {
  formatGridMessage,
  resolveGridText,
  type GridTranslateFn,
} from '../definitions/gridMessages';
import type { GridColumnMenuNotice, GridColumnPendingUndo } from '../orchestration/useGridColumnMenu';
import type { GridCopyState } from '../orchestration/useGridCopyController';
import type { GridPasteAndFillState } from '../orchestration/useGridPasteAndFill';
import type { GridPendingRowRestore } from '../orchestration/useGridStructureOps';
import type { GridStatusBannerModel } from '../ui/BaseGridStatusBanners.vue';

export interface GridStatusBannerInput {
  readonly translate: GridTranslateFn;
  readonly copyState: GridCopyState;
  readonly cancelCopy: () => void;
  readonly dismissCopyError: () => void;
  readonly pasteState: GridPasteAndFillState;
  readonly clearPasteIssues: () => void;
  readonly structureNotice: string | null;
  readonly clearStructureNotice: () => void;
  readonly editTransientError: string | null;
  readonly clearEditTransientError: () => void;
  readonly columnNotice: GridColumnMenuNotice | null;
  readonly clearColumnNotice: () => void;
  readonly pendingColumnUndo: GridColumnPendingUndo | null;
  readonly undoLastColumnChange: () => void;
  readonly clearPendingColumnUndo: () => void;
  readonly undoNotice?: string | null;
  readonly undoNoticeIsError?: boolean;
  readonly clearUndoNotice?: () => void;
  readonly pendingRowRestore?: GridPendingRowRestore | null;
  readonly restoreLastDeletedRows?: () => void;
  readonly clearPendingRowRestore?: () => void;
}

/**
 * 按优先级从网格各状态通道选出当前顶部横幅：复制进度 > 复制错误 > 粘贴校验 > 结构提示 > 编辑瞬时错误 > 列操作提示 > 删列撤回。
 */
export function resolveGridStatusBanner(input: GridStatusBannerInput): GridStatusBannerModel | null {
  const { translate } = input;
  if (input.copyState.active) {
    return {
      isError: false,
      text: formatGridMessage(translate, 'base.grid.copy.progress', {
        loaded: input.copyState.loadedRows,
        total: input.copyState.totalRows,
      }),
      actionLabel: formatGridMessage(translate, 'base.grid.action.cancel'),
      onAction: input.cancelCopy,
    };
  }
  if (input.copyState.errorMessage) {
    return {
      isError: true,
      text: resolveGridText(translate, input.copyState.errorMessage),
      actionLabel: formatGridMessage(translate, 'base.grid.action.close'),
      onAction: input.dismissCopyError,
    };
  }
  if (input.pasteState.summaryMessage) {
    return {
      isError: true,
      text: resolveGridText(translate, input.pasteState.summaryMessage),
      actionLabel: formatGridMessage(translate, 'base.grid.action.clearIssues'),
      onAction: input.clearPasteIssues,
    };
  }
  if (input.structureNotice) {
    return {
      isError: true,
      text: resolveGridText(translate, input.structureNotice),
      actionLabel: formatGridMessage(translate, 'base.grid.action.close'),
      onAction: input.clearStructureNotice,
    };
  }
  if (input.undoNotice) {
    return {
      isError: input.undoNoticeIsError ?? true,
      text: resolveGridText(translate, input.undoNotice),
      actionLabel: formatGridMessage(translate, 'base.grid.action.close'),
      onAction: input.clearUndoNotice ?? (() => {}),
    };
  }
  if (input.editTransientError) {
    return {
      isError: true,
      text: input.editTransientError,
      actionLabel: formatGridMessage(translate, 'base.grid.action.close'),
      onAction: input.clearEditTransientError,
    };
  }
  if (input.columnNotice) {
    return {
      isError: input.columnNotice.isError,
      text: input.columnNotice.text,
      actionLabel: formatGridMessage(translate, 'base.grid.action.close'),
      onAction: input.clearColumnNotice,
    };
  }
  if (input.pendingColumnUndo) {
    return {
      isError: false,
      text: formatGridMessage(translate, 'base.grid.column.undoPrompt', {
        column: input.pendingColumnUndo.columnLabel,
      }),
      actionLabel: formatGridMessage(translate, 'base.grid.action.undo'),
      onAction: input.undoLastColumnChange,
      secondaryLabel: formatGridMessage(translate, 'base.grid.action.close'),
      onSecondaryAction: input.clearPendingColumnUndo,
    };
  }
  if (input.pendingRowRestore && input.pendingRowRestore.rows.length > 0 && input.restoreLastDeletedRows) {
    return {
      isError: false,
      text: formatGridMessage(translate, 'base.grid.row.restorePrompt', {
        count: input.pendingRowRestore.rows.length,
      }),
      actionLabel: formatGridMessage(translate, 'base.grid.row.restoreAction'),
      onAction: input.restoreLastDeletedRows,
      secondaryLabel: formatGridMessage(translate, 'base.grid.action.close'),
      onSecondaryAction: input.clearPendingRowRestore,
    };
  }
  return null;
}

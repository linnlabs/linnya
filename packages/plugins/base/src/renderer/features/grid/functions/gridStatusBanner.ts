import {
  formatGridMessage,
  resolveGridText,
  type GridTranslateFn,
} from '../definitions/gridMessages';
import type { GridColumnMenuNotice } from '../orchestration/useGridColumnMenu';
import type { GridCopyState } from '../orchestration/useGridCopyController';
import type { GridPasteAndFillState } from '../orchestration/useGridPasteAndFill';
import type { TablePendingDeletePrompt } from '../orchestration/useTableUndoHistory';
import type { GridStatusBannerModel } from '../ui/BaseGridStatusBanners.vue';

export interface GridStatusBannerInput {
  readonly translate: GridTranslateFn;
  readonly copyState: GridCopyState;
  readonly cancelCopy: () => void;
  readonly dismissCopyError: () => void;
  readonly pasteState: GridPasteAndFillState;
  readonly clearPasteIssues: () => void;
  readonly structureNotice: string | null;
  readonly structureNoticeIsError?: boolean;
  readonly clearStructureNotice: () => void;
  readonly activeCellIssueMessage?: string | null;
  readonly editTransientError: string | null;
  readonly clearEditTransientError: () => void;
  readonly columnNotice: GridColumnMenuNotice | null;
  readonly clearColumnNotice: () => void;
  readonly undoNotice?: string | null;
  readonly undoNoticeIsError?: boolean;
  readonly clearUndoNotice?: () => void;
  readonly deletePrompt?: TablePendingDeletePrompt | null;
  readonly undoDeletePrompt?: () => void;
  readonly clearDeletePrompt?: () => void;
  /** 文件列操作的一句结果（没记下、打不开之类），已按语言和平台填好。 */
  readonly fileNotice?: { readonly text: string; readonly isError: boolean } | null;
  readonly clearFileNotice?: () => void;
  /** “这一列有 N 个链接等你确认”。优先级最低：别的提示都让过它，用户关掉后这次打开期间不再出现。 */
  readonly filePending?: {
    readonly text: string;
    readonly confirmLabel: string;
    /** 必须在按钮点击处理里同步执行：Host 借这次点击弹系统确认框。 */
    readonly onConfirm: () => void;
    readonly dismissLabel: string;
    readonly onDismiss: () => void;
  } | null;
}

/**
 * 按优先级选出当前网格浮动通知条内容：复制进度 > 错误提示 > 删除列/删除记录撤回提示。
 * 非删除类的列操作直接进入工具条撤销栈，不弹提示条。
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
      dismissOnly: true,
    };
  }
  if (input.pasteState.summaryMessage) {
    const baseText = resolveGridText(translate, input.pasteState.summaryMessage);
    const cellDetail = input.activeCellIssueMessage
      ? resolveGridText(translate, input.activeCellIssueMessage)
      : null;
    const text =
      cellDetail && !baseText.includes(cellDetail) ? `${baseText} · ${cellDetail}` : baseText;
    return {
      isError: true,
      text,
      actionLabel: formatGridMessage(translate, 'base.grid.action.clearIssues'),
      onAction: input.clearPasteIssues,
    };
  }
  if (input.activeCellIssueMessage) {
    return {
      isError: true,
      text: resolveGridText(translate, input.activeCellIssueMessage),
      actionLabel: formatGridMessage(translate, 'base.grid.action.clearIssues'),
      onAction: input.clearPasteIssues,
    };
  }
  if (input.structureNotice) {
    return {
      isError: input.structureNoticeIsError ?? true,
      text: resolveGridText(translate, input.structureNotice),
      actionLabel: formatGridMessage(translate, 'base.grid.action.close'),
      onAction: input.clearStructureNotice,
      dismissOnly: true,
    };
  }
  if (input.fileNotice && input.clearFileNotice) {
    return {
      isError: input.fileNotice.isError,
      text: input.fileNotice.text,
      actionLabel: formatGridMessage(translate, 'base.grid.action.close'),
      onAction: input.clearFileNotice,
      dismissOnly: true,
    };
  }
  if (input.undoNotice) {
    return {
      isError: input.undoNoticeIsError ?? true,
      text: resolveGridText(translate, input.undoNotice),
      actionLabel: formatGridMessage(translate, 'base.grid.action.close'),
      onAction: input.clearUndoNotice ?? (() => {}),
      dismissOnly: true,
    };
  }
  if (input.editTransientError) {
    return {
      isError: true,
      text: input.editTransientError,
      actionLabel: formatGridMessage(translate, 'base.grid.action.close'),
      onAction: input.clearEditTransientError,
      dismissOnly: true,
    };
  }
  if (input.columnNotice) {
    return {
      isError: input.columnNotice.isError,
      text: input.columnNotice.text,
      actionLabel: formatGridMessage(translate, 'base.grid.action.close'),
      onAction: input.clearColumnNotice,
      dismissOnly: true,
    };
  }
  if (input.deletePrompt && input.undoDeletePrompt) {
    if (input.deletePrompt.kind === 'column') {
      return {
        isError: false,
        kind: 'delete-column',
        text: formatGridMessage(translate, 'base.grid.column.deletedPrompt', {
          column: input.deletePrompt.columnLabel,
        }),
        actionLabel: formatGridMessage(translate, 'base.grid.action.undo'),
        onAction: input.undoDeletePrompt,
        secondaryLabel: formatGridMessage(translate, 'base.grid.action.close'),
        onSecondaryAction: input.clearDeletePrompt,
      };
    }
    if (input.deletePrompt.count > 0) {
      return {
        isError: false,
        kind: 'delete-rows',
        text: formatGridMessage(translate, 'base.grid.row.restorePrompt', {
          count: input.deletePrompt.count,
        }),
        actionLabel: formatGridMessage(translate, 'base.grid.row.restoreAction'),
        onAction: input.undoDeletePrompt,
        secondaryLabel: formatGridMessage(translate, 'base.grid.action.close'),
        onSecondaryAction: input.clearDeletePrompt,
      };
    }
  }
  if (input.filePending) {
    return {
      isError: false,
      kind: 'file-pending',
      text: input.filePending.text,
      actionLabel: input.filePending.confirmLabel,
      onAction: input.filePending.onConfirm,
      secondaryLabel: input.filePending.dismissLabel,
      onSecondaryAction: input.filePending.onDismiss,
    };
  }
  return null;
}

import type {
  BaseColumnChangeResult,
  BaseColumnMutation,
  BaseCommandReceipt,
  BaseRowWindowSource,
  BaseViewLayoutTarget,
} from '@plugin/base/shared';
import { shallowRef, type Ref } from 'vue';
import type { GridColumnMenuNotice, GridColumnPendingUndo } from '../definitions/columnMenuTypes';
import {
  defaultGridMessageTranslate,
  formatColumnUndoConflict,
  isColumnUndoConflict,
  formatGridMessage,
  resolveGridText,
  type GridTranslateFn,
} from '../definitions/gridMessages';
import type { BaseGridColumn } from '../definitions/gridTypes';
import { findOptionByName, isOptionEditableColumnType, pickNextOptionColor } from '../functions/gridColumnMenu';
import type { TableUndoStep } from '../functions/tableUndoStack';
import { formatTaskColumnFailure, taskColumnChangeNotice } from '../functions/taskColumns';

export interface GridColumnMutationsOptions {
  readonly source: Ref<BaseRowWindowSource>;
  readonly containerId: Ref<string>;
  readonly onColumnDuplicated?: (columnId: string) => void;
  readonly onColumnRemoved?: (columnId: string) => void;
  readonly onRecordColumnUndo?: (step: TableUndoStep) => void;
  readonly getLayoutTarget: () => BaseViewLayoutTarget;
  readonly updateLayoutRevision: (revision: number, viewId?: string) => void;
  readonly refreshWindow: () => void;
  readonly translate?: Ref<GridTranslateFn>;
}

/**
 * 列结构操作的写入通道：所有列变更都经 applyColumnMutation 发给宿主，成功后统一更新布局版本、
 * 记撤销步骤并刷新窗口；复制列、删除列、格内追加选项和“撤回最近一次列变更”也在这里。
 */
export function useGridColumnMutations(options: GridColumnMutationsOptions) {
  const getTranslate = (): GridTranslateFn =>
    options.translate?.value ?? defaultGridMessageTranslate;

  const pendingUndo = shallowRef<GridColumnPendingUndo | null>(null);
  const notice = shallowRef<GridColumnMenuNotice | null>(null);
  const undoBusy = shallowRef(false);

  function formatError(error: unknown): string {
    const translate = getTranslate();
    return error instanceof Error
      ? resolveGridText(translate, error.message)
      : formatGridMessage(translate, 'base.grid.column.operationsUnavailable');
  }

  async function applyColumnMutation(
    request: BaseColumnMutation
  ): Promise<BaseCommandReceipt<BaseColumnChangeResult>> {
    const ops = options.source.value.columnOperations;
    if (!ops) {
      return {
        ok: false,
        code: 'unavailable',
        message: formatGridMessage(getTranslate(), 'base.grid.column.operationsUnavailable'),
      };
    }
    try {
      return await ops.apply(request);
    } catch (error) {
      return { ok: false, code: 'transport_error', message: formatError(error) };
    }
  }

  /**
   * 一组列变更全部成功后收尾。接入表格撤销历史时把每一步交给它（Ctrl+Z 一步步撤回）；
   * 没接入时只保留最后一个可撤回批次，由提示条上的“撤回”按钮使用。
   */
  function finishCommittedColumnMutation(
    result: BaseColumnChangeResult,
    columnLabel: string,
    undoSteps: readonly TableUndoStep[]
  ): void {
    options.updateLayoutRevision(result.revision);
    if (options.onRecordColumnUndo) {
      for (const step of undoSteps) options.onRecordColumnUndo(step);
      pendingUndo.value = null;
    } else {
      pendingUndo.value = result.changeId ? { changeId: result.changeId, columnLabel } : null;
    }
    const taskNotice = taskColumnChangeNotice(getTranslate(), result);
    notice.value = taskNotice ? { text: taskNotice, isError: false } : null;
    options.refreshWindow();
  }

  function clearNotice(): void {
    notice.value = null;
  }

  function showNotice(text: string, isError = false): void {
    notice.value = { text, isError };
  }

  function clearPendingUndo(): void {
    pendingUndo.value = null;
  }

  async function duplicateColumn(column: BaseGridColumn): Promise<boolean> {
    const translate = getTranslate();
    const target = options.getLayoutTarget();
    if (!target.viewId) {
      showNotice(formatGridMessage(translate, 'base.grid.column.duplicateUnavailable'), true);
      return false;
    }
    const baseRequest = {
      kind: 'duplicate' as const,
      containerId: options.containerId.value,
      columnId: column.id,
      ...(column.tagId ? { tagId: column.tagId } : {}),
      viewId: target.viewId,
      expectedLayoutRevision: target.expectedLayoutRevision,
    };
    let receipt = await applyColumnMutation(baseRequest);
    if (!receipt.ok && receipt.code === 'similar_name') {
      receipt = await applyColumnMutation({ ...baseRequest, allowSimilar: true });
    }
    if (!receipt.ok) {
      showNotice(resolveGridText(translate, receipt.message), true);
      return false;
    }
    const copyLabel = formatGridMessage(translate, 'base.grid.column.copyName', {
      column: column.label,
    });
    const undoSteps: TableUndoStep[] = receipt.result.changeId
      ? [
          {
            kind: 'columnChange',
            columnId: receipt.result.columnId,
            columnLabel: copyLabel,
            ...(column.tagId ? { tagId: column.tagId } : {}),
            changeId: receipt.result.changeId,
            operation: 'duplicate',
          },
        ]
      : [];
    finishCommittedColumnMutation(receipt.result, copyLabel, undoSteps);
    // 自动编号的副本不照抄号码，而是按现在的行序重新编号；不说一声，用户会以为两列号码一一对应。
    if (column.type === 'autonumber')
      showNotice(formatGridMessage(translate, 'base.grid.column.duplicateRenumbered', { column: copyLabel }));
    options.onColumnDuplicated?.(receipt.result.columnId);
    return true;
  }

  async function removeColumnDirect(column: BaseGridColumn): Promise<boolean> {
    const receipt = await applyColumnMutation({
      kind: 'remove',
      containerId: options.containerId.value,
      columnId: column.id,
      ...(column.tagId ? { tagId: column.tagId } : {}),
      expectedLayoutRevision: options.getLayoutTarget().expectedLayoutRevision,
    });
    if (!receipt.ok) {
      // 任务状态列正被领取时不可删，提示写明有几条在领取。
      showNotice(
        formatTaskColumnFailure(getTranslate(), receipt) ?? resolveGridText(getTranslate(), receipt.message),
        true
      );
      return false;
    }
    const undoSteps: TableUndoStep[] = receipt.result.changeId
      ? [
          {
            kind: 'columnChange',
            columnId: column.id,
            columnLabel: column.label,
            ...(column.tagId ? { tagId: column.tagId } : {}),
            changeId: receipt.result.changeId,
            operation: 'remove',
          },
        ]
      : [];
    options.onColumnRemoved?.(column.id);
    finishCommittedColumnMutation(receipt.result, column.label, undoSteps);
    return true;
  }

  /**
   * 格内编辑浮层即时追加一个新选项（自动轮换取色，状态列默认归入 todo 类别）。
   */
  async function appendOptionToColumn(
    column: BaseGridColumn,
    rawName: string
  ): Promise<
    | { readonly ok: true; readonly revision: number; readonly alreadyExisted: boolean }
    | { readonly ok: false; readonly message: string }
  > {
    const translate = getTranslate();
    if (!isOptionEditableColumnType(column.type)) {
      return {
        ok: false,
        message: formatGridMessage(translate, 'base.grid.column.operationsUnavailable'),
      };
    }
    const trimmed = rawName.trim();
    if (!trimmed) {
      return {
        ok: false,
        message: formatGridMessage(translate, 'base.grid.column.optionsBlankName', { index: 1 }),
      };
    }
    const existing = column.options ?? [];
    if (findOptionByName(existing, trimmed)) {
      return {
        ok: true,
        revision: options.getLayoutTarget().expectedLayoutRevision,
        alreadyExisted: true,
      };
    }
    const nextColor = pickNextOptionColor(existing.map(opt => opt.color));
    const nextOptions = [
      ...existing,
      {
        name: trimmed,
        color: nextColor,
        ...(column.type === 'status' ? { category: 'todo' as const } : {}),
      },
    ];
    const receipt = await applyColumnMutation({
      kind: 'options',
      containerId: options.containerId.value,
      columnId: column.id,
      ...(column.tagId ? { tagId: column.tagId } : {}),
      options: nextOptions,
      expectedLayoutRevision: options.getLayoutTarget().expectedLayoutRevision,
    });
    if (!receipt.ok) {
      return {
        ok: false,
        message: formatGridMessage(translate, 'base.grid.choice.createOptionFailed', {
          reason: resolveGridText(translate, receipt.message),
        }),
      };
    }
    options.updateLayoutRevision(receipt.result.revision);
    options.refreshWindow();
    return { ok: true, revision: receipt.result.revision, alreadyExisted: false };
  }

  async function undoLastColumnChange(): Promise<boolean> {
    const undo = pendingUndo.value;
    if (!undo || undoBusy.value) return false;
    const translate = getTranslate();
    undoBusy.value = true;
    try {
      const receipt = await applyColumnMutation({
        kind: 'undo',
        containerId: options.containerId.value,
        changeId: undo.changeId,
        expectedLayoutRevision: options.getLayoutTarget().expectedLayoutRevision,
      });
      if (!receipt.ok) {
        const message =
          isColumnUndoConflict(receipt.code)
            ? formatColumnUndoConflict(translate, receipt.code)
            : resolveGridText(translate, receipt.message);
        notice.value = { isError: true, text: message };
        return false;
      }
      options.updateLayoutRevision(receipt.result.revision);
      pendingUndo.value = null;
      const taskNotice = taskColumnChangeNotice(translate, receipt.result);
      notice.value = taskNotice ? { text: taskNotice, isError: false } : null;
      options.refreshWindow();
      return true;
    } finally {
      undoBusy.value = false;
    }
  }

  return {
    pendingUndo,
    notice,
    undoBusy,
    formatError,
    applyColumnMutation,
    finishCommittedColumnMutation,
    clearNotice,
    showNotice,
    clearPendingUndo,
    duplicateColumn,
    removeColumnDirect,
    appendOptionToColumn,
    undoLastColumnChange,
  };
}

export type GridColumnMutations = ReturnType<typeof useGridColumnMutations>;

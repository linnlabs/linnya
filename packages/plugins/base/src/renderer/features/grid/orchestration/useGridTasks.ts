import { errorToString } from '@linnya/foundation';
import { formatHistoryTime } from '@app/schemas';
import type { BaseWindowRow } from '@plugin/base/shared';
import { computed, shallowRef, watch, type ComputedRef } from 'vue';
import type { GridTranslateFn } from '../definitions/gridMessages';
import type { BaseGridTableSource } from '../definitions/gridTypes';
import { formatTaskMessage } from '../definitions/taskMessages';
import type {
  BaseGridHumanTaskActionKind,
  BaseGridTaskActionKind,
  BaseGridTaskActionRequest,
  BaseGridTaskRowState,
} from '../definitions/taskTypes';

export interface GridTaskNotice {
  readonly isError: boolean;
  readonly rowId: string;
  readonly text: string;
}

/** 待确认的“结束领取”动作：放回待办或取消任务。 */
export interface PendingTaskReclaim {
  readonly row: BaseWindowRow;
  readonly state: BaseGridTaskRowState;
  readonly action: 'reclaim' | 'cancel';
}

export interface PendingTaskReturn {
  readonly row: BaseWindowRow;
  readonly state: BaseGridTaskRowState;
  readonly anchorEl: HTMLElement | null;
  readonly draft: string;
  readonly error: string | null;
}

export interface UseGridTasksOptions {
  readonly table: ComputedRef<BaseGridTableSource>;
  readonly translate: ComputedRef<GridTranslateFn>;
  readonly onEmitAction?: (request: BaseGridTaskActionRequest) => void;
  readonly onActionCommitted?: (rowId: string, action: BaseGridTaskActionKind) => void;
}

export function formatTaskLastActivity(
  timestamp: number | null,
  translate: GridTranslateFn
): string {
  if (timestamp === null || !Number.isFinite(timestamp)) {
    return formatTaskMessage(translate, 'base.grid.task.noActivity');
  }
  const locale =
    typeof document !== 'undefined' && document.documentElement.lang
      ? document.documentElement.lang
      : 'zh-CN';
  return (
    formatHistoryTime(timestamp, { locale }) ||
    formatTaskMessage(translate, 'base.grid.task.noActivity')
  );
}

/**
 * 任务表协作与人工审核编排：
 * - 只读取端口提供的动作状态，不在前端推断任务状态机或权限规则；
 * - 统一收口“放回待办 / 取消任务二次确认”“退回必填意见”与“通过”的执行流程，供网格、详情面板与看板共享。
 */
export function useGridTasks(options: UseGridTasksOptions) {
  const busyRowId = shallowRef<string | null>(null);
  const taskNotice = shallowRef<GridTaskNotice | null>(null);
  const pendingReclaim = shallowRef<PendingTaskReclaim | null>(null);
  const pendingReturn = shallowRef<PendingTaskReturn | null>(null);
  const stateOverrides = shallowRef<
    ReadonlyMap<string, { readonly version: number; readonly state: BaseGridTaskRowState }>
  >(new Map());

  const hasTaskPort = computed(() => Boolean(options.table.value.tasks));

  watch(
    () => [options.table.value.containerId, options.table.value.tasks],
    () => {
      stateOverrides.value = new Map();
      taskNotice.value = null;
      pendingReclaim.value = null;
      pendingReturn.value = null;
    }
  );

  function getRowState(row: BaseWindowRow | undefined): BaseGridTaskRowState | null {
    const port = options.table.value.tasks;
    if (!port || !row) return null;
    const override = stateOverrides.value.get(row.rowId);
    if (override && override.version >= row.version) {
      return override.state;
    }
    return port.getRowState(row);
  }

  function clearNotice(): void {
    taskNotice.value = null;
  }

  function cancelPendingDialog(): void {
    pendingReclaim.value = null;
    pendingReturn.value = null;
  }

  function updateReturnDraft(nextDraft: string): void {
    const current = pendingReturn.value;
    if (!current) return;
    pendingReturn.value = { ...current, draft: nextDraft, error: null };
  }

  async function executeTaskAction(
    row: BaseWindowRow,
    action: BaseGridTaskActionKind,
    note?: string,
    stopActiveRun?: boolean
  ): Promise<boolean> {
    const trimmedNote = note?.trim() ?? '';
    const request: BaseGridTaskActionRequest = {
      containerId: options.table.value.containerId,
      rowId: row.rowId,
      version: row.version,
      action,
      ...(trimmedNote.length > 0 ? { note: trimmedNote } : {}),
      ...(stopActiveRun ? { stopActiveRun } : {}),
    };
    options.onEmitAction?.(request);

    const exec = options.table.value.tasks?.executeAction;
    if (!exec) {
      options.onActionCommitted?.(row.rowId, action);
      return true;
    }

    busyRowId.value = row.rowId;
    taskNotice.value = null;
    try {
      const receipt = await exec(request);
      if (!receipt.ok) {
        const text =
          receipt.code === 'already_claimed' && receipt.claimedByLabel
            ? formatTaskMessage(options.translate.value, 'base.grid.task.claimedByOtherConflict', {
                claimant: receipt.claimedByLabel,
                reason: receipt.message,
              })
            : formatTaskMessage(options.translate.value, 'base.grid.task.actionFailed', {
                reason: receipt.message,
              });
        taskNotice.value = { isError: true, rowId: row.rowId, text };
        return false;
      }

      if (receipt.rowState) {
        const next = new Map(stateOverrides.value);
        next.set(row.rowId, { version: receipt.version, state: receipt.rowState });
        stateOverrides.value = next;
      }
      options.onActionCommitted?.(row.rowId, action);
      return true;
    } catch (error) {
      taskNotice.value = {
        isError: true,
        rowId: row.rowId,
        text: formatTaskMessage(options.translate.value, 'base.grid.task.actionFailed', {
          reason: errorToString(error),
        }),
      };
      return false;
    } finally {
      if (busyRowId.value === row.rowId) busyRowId.value = null;
    }
  }

  /**
   * 入口动作分发：通过直接执行；放回待办和取消任务弹出确认框；退回打开意见输入浮层（详情面板可走就地表单直接调 `executeTaskAction`）。
   */
  function requestHumanAction(
    row: BaseWindowRow,
    action: BaseGridHumanTaskActionKind,
    anchorEl?: HTMLElement | null
  ): void {
    const state = getRowState(row);
    if (!state) return;
    if (action === 'approve') {
      cancelPendingDialog();
      void executeTaskAction(row, 'approve');
      return;
    }
    if (action === 'reclaim' || action === 'cancel') {
      pendingReturn.value = null;
      pendingReclaim.value = { row, state, action };
      return;
    }
    pendingReclaim.value = null;
    pendingReturn.value = {
      row,
      state,
      anchorEl: anchorEl ?? null,
      draft: '',
      error: null,
    };
  }

  async function confirmReclaim(choice: { readonly stopActiveRun: boolean }): Promise<boolean> {
    const target = pendingReclaim.value;
    if (!target) return false;
    pendingReclaim.value = null;
    return executeTaskAction(target.row, target.action, undefined, choice.stopActiveRun);
  }

  async function submitPendingReturn(): Promise<boolean> {
    const target = pendingReturn.value;
    if (!target) return false;
    const trimmed = target.draft.trim();
    if (!trimmed) return false;
    const ok = await executeTaskAction(target.row, 'return', trimmed);
    if (ok) {
      pendingReturn.value = null;
      return true;
    }
    // 端口拒绝时保留用户刚写的意见，并把原因原样反馈到浮层内。
    if (pendingReturn.value?.row.rowId === target.row.rowId) {
      pendingReturn.value = {
        ...pendingReturn.value,
        error: taskNotice.value?.text ?? null,
      };
    }
    return false;
  }

  return {
    hasTaskPort,
    busyRowId,
    taskNotice,
    pendingReclaim,
    pendingReturn,
    getRowState,
    clearNotice,
    cancelPendingDialog,
    updateReturnDraft,
    requestHumanAction,
    confirmReclaim,
    submitPendingReturn,
    executeTaskAction,
  };
}

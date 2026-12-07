import { errorToString } from '@linnya/foundation';
import { formatHistoryTime } from '@app/schemas';
import type { BaseWindowRow } from '@plugin/base/shared';
import { computed, shallowRef, watch, type ComputedRef } from 'vue';
import type { GridTranslateFn } from '../definitions/gridMessages';
import type { BaseGridTableSource } from '../definitions/gridTypes';
import { formatTaskMessage } from '../definitions/taskMessages';
import type {
  BaseGridTaskActionKind,
  BaseGridTaskActionRequest,
  BaseGridTaskRowState,
} from '../definitions/taskTypes';

export interface GridTaskNotice {
  readonly isError: boolean;
  readonly rowId: string;
  readonly text: string;
}

export interface UseGridTasksOptions {
  readonly table: ComputedRef<BaseGridTableSource>;
  readonly translate: ComputedRef<GridTranslateFn>;
  readonly onEmitAction?: (request: BaseGridTaskActionRequest) => void;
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
 * 任务表交互编排：只读取宿主/端口提供的行投影并派发或转发动作，不在前端推断任务状态机或权限规则。
 */
export function useGridTasks(options: UseGridTasksOptions) {
  const busyRowId = shallowRef<string | null>(null);
  const taskNotice = shallowRef<GridTaskNotice | null>(null);
  const stateOverrides = shallowRef<
    ReadonlyMap<string, { readonly version: number; readonly state: BaseGridTaskRowState }>
  >(new Map());

  const hasTaskPort = computed(() => Boolean(options.table.value.tasks));

  watch(
    () => [options.table.value.containerId, options.table.value.tasks],
    () => {
      stateOverrides.value = new Map();
      taskNotice.value = null;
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

  async function executeTaskAction(
    row: BaseWindowRow,
    action: BaseGridTaskActionKind,
    note?: string
  ): Promise<boolean> {
    const request: BaseGridTaskActionRequest = {
      containerId: options.table.value.containerId,
      rowId: row.rowId,
      version: row.version,
      action,
      ...(note && note.trim().length > 0 ? { note: note.trim() } : {}),
    };
    options.onEmitAction?.(request);

    const exec = options.table.value.tasks?.executeAction;
    if (!exec) return true;

    busyRowId.value = row.rowId;
    taskNotice.value = null;
    try {
      const receipt = await exec(request);
      if (!receipt.ok) {
        const text =
          receipt.code === 'already_claimed' && receipt.claimedByLabel
            ? formatTaskMessage(options.translate.value, 'base.grid.task.claimConflict', {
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

  return {
    hasTaskPort,
    busyRowId,
    taskNotice,
    getRowState,
    clearNotice,
    executeTaskAction,
  };
}

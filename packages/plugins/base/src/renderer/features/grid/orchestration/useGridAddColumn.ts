import { computed, getCurrentInstance, shallowRef } from 'vue';
import type { BaseTaskColumnType } from '@plugin/base/shared';
import { countTableRows } from '../../rowWindowTransport';
import type { BaseGridTableSource } from '../definitions/gridTypes';
import {
  formatGridMessage,
  resolveGridText,
  type GridTranslateFn,
} from '../definitions/gridMessages';
import { submitNewColumns } from './submitNewColumns';
import type { useGridStructureOps } from './useGridStructureOps';
import type { useTableUndoHistory } from './useTableUndoHistory';
import type {
  BaseGridAddColumnRequest,
  BaseGridNewColumnPlacement,
  BaseGridNewColumnSubmitPayload,
} from '../ui/BaseGridNewColumnPopover.vue';

export function useGridAddColumn(options: {
  readonly table: BaseGridTableSource;
  readonly translate: GridTranslateFn;
  readonly insertIndicator?: { readonly columnId: string; readonly side: 'left' | 'right' } | null;
  readonly addColumnActive?: boolean;
  readonly onAddColumn: (request: BaseGridAddColumnRequest) => void;
  readonly hasColumnOperations: () => boolean;
  readonly currentLayoutTarget: ReturnType<typeof useGridStructureOps>['currentLayoutTarget'];
  readonly updateLayoutRevision: ReturnType<typeof useGridStructureOps>['updateLayoutRevision'];
  readonly recordStep: ReturnType<typeof useTableUndoHistory>['recordStep'];
}) {
  const instance = getCurrentInstance();
  const internalAddPopover = shallowRef<{
    readonly anchorEl: HTMLElement;
    readonly placement: BaseGridNewColumnPlacement | null;
    readonly busy: boolean;
    readonly error: string | null;
    readonly similarName: string | null;
    /** 表里已有记录；选中任务状态后才数，未数前按没有处理。 */
    readonly hasRecords: boolean;
  } | null>(null);

  const effectiveInsertIndicator = computed(() => {
    if (options.insertIndicator) return options.insertIndicator;
    const placement = internalAddPopover.value?.placement;
    return placement ? { columnId: placement.anchorColumnId, side: placement.side } : null;
  });

  const effectiveAddColumnActive = computed(
    () =>
      options.addColumnActive ||
      Boolean(internalAddPopover.value && !internalAddPopover.value.placement)
  );

  function requestAddOrInsertColumn(request: BaseGridAddColumnRequest): void {
    const hasHostListener = Boolean(instance?.vnode.props?.onAddColumn);
    if (hasHostListener) {
      options.onAddColumn(request);
      return;
    }
    if (!options.hasColumnOperations()) return;
    if (
      internalAddPopover.value &&
      internalAddPopover.value.anchorEl === request.anchorEl &&
      internalAddPopover.value.placement?.anchorColumnId === request.placement?.anchorColumnId &&
      internalAddPopover.value.placement?.side === request.placement?.side
    ) {
      internalAddPopover.value = null;
      return;
    }
    internalAddPopover.value = {
      anchorEl: request.anchorEl,
      placement: request.placement ?? null,
      busy: false,
      error: null,
      similarName: null,
      hasRecords: false,
    };
  }

  function handleHeaderAddColumn(anchorEl: HTMLElement): void {
    requestAddOrInsertColumn({ anchorEl, fromHeader: true });
  }

  /**
   * 选中任务状态时数一次整张表，不套视图筛选：被筛掉的旧记录同样会是空状态。
   * 已有记录时表单说明旧记录要设为待办才能领取。
   */
  async function handleTaskTypeChange(taskType: BaseTaskColumnType | null): Promise<void> {
    const opened = internalAddPopover.value;
    if (!opened || taskType !== 'task_status') return;
    try {
      const count = await countTableRows({ containerId: options.table.containerId, sorts: [] });
      const current = internalAddPopover.value;
      if (current?.anchorEl === opened.anchorEl) internalAddPopover.value = { ...current, hasRecords: count > 0 };
    } catch (error) {
      const current = internalAddPopover.value;
      if (current?.anchorEl !== opened.anchorEl) return;
      internalAddPopover.value = {
        ...current,
        error:
          error instanceof Error
            ? resolveGridText(options.translate, error.message)
            : formatGridMessage(options.translate, 'base.grid.column.operationsUnavailable'),
      };
    }
  }

  function closeInternalAddPopover(): void {
    internalAddPopover.value = null;
  }

  async function submitInternalAddPopover(payload: BaseGridNewColumnSubmitPayload): Promise<void> {
    const current = internalAddPopover.value;
    const ops = options.table.source.columnOperations;
    if (!current || !ops || current.busy) return;
    internalAddPopover.value = { ...current, busy: true, error: null };
    try {
      const target = options.currentLayoutTarget();
      const submitted = await submitNewColumns(
        ops,
        options.translate,
        {
          containerId: options.table.containerId,
          viewId: target.viewId,
          expectedLayoutRevision: target.expectedLayoutRevision,
        },
        payload
      );
      if (!submitted.ok) {
        internalAddPopover.value = {
          ...current,
          busy: false,
          error: submitted.message,
          similarName: submitted.code === 'similar_name' ? payload.name : null,
        };
        return;
      }
      options.updateLayoutRevision(submitted.revision);
      // 一次提交建出的几列记成一步：按一次撤销全部移除，再按一次重做全部恢复。
      options.recordStep({
        kind: 'columnCreate',
        columns: submitted.columns.map(column => ({ columnId: column.columnId, columnLabel: column.name })),
      });
      internalAddPopover.value = null;
    } catch (error) {
      internalAddPopover.value = {
        ...current,
        busy: false,
        error:
          error instanceof Error
            ? resolveGridText(options.translate, error.message)
            : formatGridMessage(options.translate, 'base.grid.column.operationsUnavailable'),
        similarName: null,
      };
    }
  }

  return {
    internalAddPopover,
    effectiveInsertIndicator,
    effectiveAddColumnActive,
    requestAddOrInsertColumn,
    handleHeaderAddColumn,
    closeInternalAddPopover,
    submitInternalAddPopover,
    handleTaskTypeChange,
  };
}

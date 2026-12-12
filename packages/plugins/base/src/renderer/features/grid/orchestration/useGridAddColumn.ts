import { computed, getCurrentInstance, shallowRef } from 'vue';
import type { BaseGridTableSource } from '../definitions/gridTypes';
import {
  formatGridMessage,
  resolveGridText,
  type GridTranslateFn,
} from '../definitions/gridMessages';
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
    };
  }

  function handleHeaderAddColumn(anchorEl: HTMLElement): void {
    requestAddOrInsertColumn({ anchorEl, fromHeader: true });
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
      const receipt = await ops.apply({
        kind: 'create',
        containerId: options.table.containerId,
        viewId: target.viewId,
        expectedLayoutRevision: target.expectedLayoutRevision,
        name: payload.name,
        type: payload.type,
        ...(payload.options ? { options: payload.options } : {}),
        ...(payload.settings ? { settings: payload.settings } : {}),
        ...(payload.targetTableId === 'project:any'
          ? { anyTarget: true }
          : payload.targetTableId
            ? { targetTableId: payload.targetTableId }
            : {}),
        ...(payload.placement ? { placement: payload.placement } : {}),
        ...(payload.allowSimilar ? { allowSimilar: true } : {}),
      });
      if (!receipt.ok) {
        internalAddPopover.value = {
          ...current,
          busy: false,
          error: resolveGridText(options.translate, receipt.message),
          similarName: receipt.code === 'similar_name' ? payload.name : null,
        };
        return;
      }
      options.updateLayoutRevision(receipt.result.revision);
      options.recordStep({
        kind: 'columnCreate',
        columnId: receipt.result.columnId,
        columnLabel: payload.name,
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
  };
}

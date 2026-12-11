import { nextTick, shallowRef } from 'vue';
import type { BaseWindowRow } from '@plugin/base/shared';
import { isEditableEventTarget } from '../../../shared/functions/isEditableEventTarget';
import type { GridRowMenuActionId } from '../definitions/gridTypes';
import type { GridOpenRowMenu } from '../ui/BaseGridRowMenu.vue';
import type { useGridRuntime } from './useGridRuntime';

export function useGridRowMenu(
  grid: Pick<
    ReturnType<typeof useGridRuntime>,
    | 'ensureRowActiveForDetail'
    | 'selectionBounds'
    | 'columnMenu'
    | 'selectRowForMenu'
    | 'consumePointerHandledRowHandle'
    | 'renderedRows'
    | 'exposed'
    | 'structureOps'
  >,
  onOpenDetail: (rowId: string) => void
) {
  const {
    ensureRowActiveForDetail,
    selectionBounds,
    columnMenu,
    selectRowForMenu,
    consumePointerHandledRowHandle,
    renderedRows,
    exposed,
    structureOps,
  } = grid;
  function handleOpenRowDetail(rowIndex: number, rowId: string): void {
    ensureRowActiveForDetail(rowIndex);
    onOpenDetail(rowId);
  }

  const openRowMenu = shallowRef<GridOpenRowMenu | null>(null);

  function resolveMenuDeleteRowCount(rowIndex: number): number {
    const bounds = selectionBounds.value;
    if (bounds && bounds.rowCount > 1 && rowIndex >= bounds.startRow && rowIndex <= bounds.endRow) {
      return bounds.rowCount;
    }
    return 1;
  }

  function openRowActionMenu(
    rowIndex: number,
    record: BaseWindowRow | undefined,
    anchorEl: HTMLElement | null,
    point: { readonly x: number; readonly y: number } | null
  ): void {
    if (!record) return;
    columnMenu.closeMenu();
    if (
      anchorEl &&
      openRowMenu.value?.rowId === record.rowId &&
      openRowMenu.value.anchorEl === anchorEl
    ) {
      openRowMenu.value = null;
      return;
    }
    selectRowForMenu(rowIndex, record.rowId);
    openRowMenu.value = {
      rowIndex,
      rowId: record.rowId,
      anchorEl,
      point,
      deleteRowCount: resolveMenuDeleteRowCount(rowIndex),
    };
  }

  function handleRowHandleClick(
    rowIndex: number,
    record: BaseWindowRow,
    anchorEl: HTMLElement | null
  ): void {
    if (consumePointerHandledRowHandle(anchorEl)) return;
    openRowActionMenu(rowIndex, record, anchorEl, null);
  }

  function closeRowMenu(): void {
    openRowMenu.value = null;
  }

  function handleBodyContextMenu(event: MouseEvent): void {
    const target = event.target;
    if (!(target instanceof HTMLElement)) return;
    if (isEditableEventTarget(target)) return;
    const rowEl = target.closest<HTMLElement>('.base-grid__row[data-row-index]');
    if (!rowEl) return;
    const rawIdx = rowEl.getAttribute('data-row-index');
    if (rawIdx === null) return;
    const rowIndex = Number(rawIdx);
    if (!Number.isSafeInteger(rowIndex)) return;
    const item = renderedRows.value.find(
      entry => entry.kind === 'data' && entry.slot.index === rowIndex
    );
    if (!item || item.kind !== 'data' || !item.record) return;
    event.preventDefault();
    openRowActionMenu(rowIndex, item.record, null, { x: event.clientX, y: event.clientY });
  }

  function restoreGridFocusAfterRowMenu(): void {
    void nextTick(() => {
      exposed.focusActiveCell();
    });
  }

  function handleRowMenuAction(action: GridRowMenuActionId): void {
    const menu = openRowMenu.value;
    openRowMenu.value = null;
    if (!menu) return;
    if (action === 'openDetail') {
      handleOpenRowDetail(menu.rowIndex, menu.rowId);
      return;
    }
    if (action === 'duplicate') {
      void structureOps.duplicateRowAt(menu.rowIndex).finally(restoreGridFocusAfterRowMenu);
      return;
    }
    if (action === 'insertBelow') {
      void structureOps.insertRowBelowIndex(menu.rowIndex).finally(restoreGridFocusAfterRowMenu);
      return;
    }
    if (action === 'delete') {
      void structureOps.deleteRowAt(menu.rowIndex).finally(restoreGridFocusAfterRowMenu);
    }
  }

  return {
    openRowMenu,
    openRowActionMenu,
    handleOpenRowDetail,
    handleRowHandleClick,
    closeRowMenu,
    handleBodyContextMenu,
    handleRowMenuAction,
  };
}

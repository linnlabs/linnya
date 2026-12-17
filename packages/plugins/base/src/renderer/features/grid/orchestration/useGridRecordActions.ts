import { shallowRef, type Ref } from 'vue';
import type { BaseGridTableSource, GridRecordActionId } from '../definitions/gridTypes';
import { buildGroupNewRowCells, type GridGroupSection } from '../functions/gridGrouping';
import { buildViewRowQuery } from '../../rowWindowTransport/buildViewRowQuery';
import {
  defaultGridMessageTranslate,
  type GridTranslateFn,
} from '../definitions/gridMessages';
import { formatGridWriteFailure } from '../functions/writeFailures';
import type { useGridColumnLayout } from './useGridColumnLayout';
import type { useGridGrouping } from './useGridGrouping';
import type { useGridEditController } from './useGridEditController';
import type { useGridSelectionAndKeyboard } from './useGridSelectionAndKeyboard';
import type { useGridStructureOps } from './useGridStructureOps';
import type { useRowWindowController } from './useRowWindowController';
import type { useTableUndoHistory } from './useTableUndoHistory';

export function useGridRecordActions(deps: {
  table: Ref<BaseGridTableSource>;
  sourceRef: Ref<BaseGridTableSource['source']>;
  containerIdRef: Ref<string>;
  displayGrouped: Ref<boolean>;
  groupColumnIdRef: Ref<string | undefined>;
  grouping: ReturnType<typeof useGridGrouping>;
  selectionAndKeyboard: Pick<
    ReturnType<typeof useGridSelectionAndKeyboard>,
    'selectCellAt' | 'scrollToRow' | 'selectionState'
  >;
  requestCurrentWindow: () => void;
  windowController: Pick<
    ReturnType<typeof useRowWindowController>,
    'rowCount' | 'waitForRefresh' | 'refresh'
  >;
  editController: Pick<ReturnType<typeof useGridEditController>, 'session' | 'commitEdit'>;
  columnLayout: Pick<ReturnType<typeof useGridColumnLayout>, 'columnIndexById'>;
  undoHistory: Pick<ReturnType<typeof useTableUndoHistory>, 'recordStep'>;
  structure: () => Pick<
    ReturnType<typeof useGridStructureOps>,
    'insertRowBelowActive' | 'duplicateRecord' | 'insertRowAfter' | 'deleteRecords'
  >;
  reportError: (message: string) => void;
  translate?: Ref<GridTranslateFn>;
}) {
  async function focusRowById(
    rowId: string,
    opts?: {
      readonly selectFirstCell?: boolean;
      readonly columnIndex?: number;
      readonly visibleOnly?: boolean;
    }
  ): Promise<boolean> {
    const columnIndex = opts?.columnIndex ?? (opts?.selectFirstCell ? 0 : undefined);
    const baseQuery = buildViewRowQuery(deps.table.value);
    if (deps.displayGrouped.value && deps.groupColumnIdRef.value) {
      await deps.grouping.reloadGroups();
      const located = await deps.grouping.locateRow(rowId, !opts?.visibleOnly);
      if (!located) return false;
      if (located.section.collapsed) deps.grouping.expandGroup(located.section.keyId);
      const targetSection = deps.grouping.sections.value.find(
        section => section.keyId === located.section.keyId
      );
      if (!targetSection || targetSection.collapsed) return false;
      const targetFlat = targetSection.firstDataFlatIndex + located.indexInGroup;
      if (columnIndex !== undefined) {
        deps.selectionAndKeyboard.selectCellAt(targetFlat, columnIndex, rowId);
      } else {
        deps.selectionAndKeyboard.scrollToRow(targetFlat, rowId);
      }
      deps.requestCurrentWindow();
      return true;
    }

    await deps.windowController.waitForRefresh();
    const located = await deps.sourceRef.value.locate(baseQuery, rowId);
    if (located === null) return false;
    // 并发 SSE 重置可能打断首次计数，若定位到的行号超出当前计数再补读一次计数，避免被旧行数钳制。
    if (located >= deps.windowController.rowCount.value) {
      await deps.windowController.refresh();
    }
    if (columnIndex !== undefined) {
      deps.selectionAndKeyboard.selectCellAt(located, columnIndex, rowId);
    } else {
      deps.selectionAndKeyboard.scrollToRow(located, rowId);
    }
    deps.requestCurrentWindow();
    return true;
  }

  async function focusCellById(rowId: string, columnId?: string) {
    if (deps.editController.session.value && !(await deps.editController.commitEdit()))
      return 'blocked';
    const columnIndex =
      columnId === undefined ? 0 : deps.columnLayout.columnIndexById.value.get(columnId);
    if (columnIndex === undefined) return 'unavailable';
    return (await focusRowById(rowId, { columnIndex, visibleOnly: true }))
      ? 'focused'
      : 'unavailable';
  }

  async function insertRowBelowActiveAndSelectFirstCell(): Promise<string | null> {
    if (!deps.sourceRef.value.operations?.addRow) return null;
    const newRowId = await deps.structure().insertRowBelowActive();
    if (!newRowId) return null;
    const active = deps.selectionAndKeyboard.selectionState.value.active;
    if (active && active.rowId === newRowId) {
      deps.selectionAndKeyboard.selectCellAt(active.rowIndex, 0, newRowId);
    } else {
      await focusRowById(newRowId, { selectFirstCell: true });
    }
    return newRowId;
  }

  /**
   * 对一条记录执行行菜单里的同一组动作（复制、在下方新建、移入回收站），供记录详情的“更多”菜单调用。
   * 按稳定行 ID 与版本执行，不看网格当前选区：详情里只针对正在看的这一条。返回新建或复制出的行 ID。
   */
  async function runRecordAction(
    record: { readonly rowId: string; readonly version: number },
    action: GridRecordActionId
  ): Promise<string | null> {
    if (action === 'duplicate') return deps.structure().duplicateRecord(record);
    if (action === 'insertBelow') return deps.structure().insertRowAfter(record.rowId);
    await deps.structure().deleteRecords([record]);
    return null;
  }

  const addingGroupKeyId = shallowRef<string | null>(null);

  function canAddRowInGroup(section: GridGroupSection): boolean {
    if (!deps.sourceRef.value.operations?.addRow) return false;
    return (
      buildGroupNewRowCells(
        deps.grouping.displayedColumn.value,
        section.key,
        deps.grouping.displayedDateUnit.value,
        section.label
      ) !== null
    );
  }

  async function createRowInGroup(section: GridGroupSection): Promise<boolean> {
    const addRowFn = deps.sourceRef.value.operations?.addRow;
    const cells = buildGroupNewRowCells(
      deps.grouping.displayedColumn.value,
      section.key,
      deps.grouping.displayedDateUnit.value,
      section.label
    );
    if (!addRowFn || !cells || addingGroupKeyId.value !== null) return false;

    let afterRowId: string | null = null;
    if (!section.collapsed && section.visibleDataCount > 0) {
      const lastFlat = section.firstDataFlatIndex + section.visibleDataCount - 1;
      afterRowId = deps.grouping.getDataRow(lastFlat)?.rowId ?? null;
    }

    addingGroupKeyId.value = section.keyId;
    try {
      const receipt = await addRowFn({
        containerId: deps.containerIdRef.value,
        afterRowId,
        cells,
      });
      if (!receipt.ok) {
        deps.reportError(
          formatGridWriteFailure(deps.translate?.value ?? defaultGridMessageTranslate, receipt)
        );
        return false;
      }
      deps.undoHistory.recordStep({
        kind: 'addRows',
        rows: [{ rowId: receipt.result.rowId, baseVersion: 0, version: receipt.result.version }],
      });
      deps.grouping.expandGroup(section.keyId);
      await focusRowById(receipt.result.rowId);
      return true;
    } finally {
      addingGroupKeyId.value = null;
    }
  }

  return {
    focusRowById,
    focusCellById,
    insertRowBelowActiveAndSelectFirstCell,
    runRecordAction,
    addingGroupKeyId,
    canAddRowInGroup,
    createRowInGroup,
  };
}

import { getCurrentScope, shallowRef, type Ref } from 'vue';
import type { BaseGridColumn, BaseGridTableSource, GridRecordActionId } from '../definitions/gridTypes';
import { buildGroupNewRowCells, type GridGroupSection } from '../functions/gridGrouping';
import { buildViewRowQuery } from '../../rowWindowTransport/buildViewRowQuery';
import {
  defaultGridMessageTranslate,
  type GridTranslateFn,
} from '../definitions/gridMessages';
import { formatGridWriteFailure } from '../functions/writeFailures';
import { createTableRow } from './createTableRow';
import type { useGridColumnLayout } from './useGridColumnLayout';
import type { useGridGrouping } from './useGridGrouping';
import type { useGridEditController } from './useGridEditController';
import type { useGridSelectionAndKeyboard } from './useGridSelectionAndKeyboard';
import type { useGridStructureOps } from './useGridStructureOps';
import type { useRowWindowController } from './useRowWindowController';
import type { TableUndoChangedCell } from './useTableUndoHistory';

export function useGridRecordActions(deps: {
  table: Ref<BaseGridTableSource>;
  sourceRef: Ref<BaseGridTableSource['source']>;
  containerIdRef: Ref<string>;
  columns: Ref<readonly BaseGridColumn[]>;
  hiddenColumns?: Ref<readonly BaseGridColumn[]>;
  openRowDetail?: (rowId: string) => void;
  displayGrouped: Ref<boolean>;
  groupColumnIdRef: Ref<string | undefined>;
  grouping: ReturnType<typeof useGridGrouping>;
  selectionAndKeyboard: Pick<
    ReturnType<typeof useGridSelectionAndKeyboard>,
    'selectCellAt' | 'scrollToRow' | 'selectionState' | 'revealRange'
  >;
  requestCurrentWindow: () => void;
  windowController: Pick<
    ReturnType<typeof useRowWindowController>,
    'rowCount' | 'waitForRefresh' | 'refresh'
  >;
  editController: Pick<ReturnType<typeof useGridEditController>, 'session' | 'commitEdit'>;
  columnLayout: Pick<ReturnType<typeof useGridColumnLayout>, 'columnIndexById'>;
  structure: () => Pick<
    ReturnType<typeof useGridStructureOps>,
    'insertRowBelowActive' | 'duplicateRecord' | 'insertRowAfter' | 'deleteRecords'
  >;
  reportError: (message: string) => void;
  translate?: Ref<GridTranslateFn>;
}) {
  const scope = getCurrentScope();
  const isGrouped = () => Boolean(deps.displayGrouped.value && deps.groupColumnIdRef.value);

  /** 定位前先等行的排列与数据一致：分组重取组列表，平铺等正在进行的刷新。 */
  async function refreshRowPositions(): Promise<void> {
    if (isGrouped()) await deps.grouping.reloadGroups();
    else await deps.windowController.waitForRefresh();
  }

  /** 记录在屏幕行序里的位置；不在当前结果里返回 null。visibleOnly 时折叠组里的行也算不在。 */
  async function locateRowIndex(rowId: string, visibleOnly: boolean): Promise<number | null> {
    if (isGrouped()) {
      const located = await deps.grouping.locateRow(rowId, !visibleOnly);
      if (!located) return null;
      if (located.section.collapsed) deps.grouping.expandGroup(located.section.keyId);
      const section = deps.grouping.sections.value.find(
        item => item.keyId === located.section.keyId
      );
      return section && !section.collapsed
        ? section.firstDataFlatIndex + located.indexInGroup
        : null;
    }
    const located = await deps.sourceRef.value.locate(buildViewRowQuery(deps.table.value), rowId);
    // 并发 SSE 重置可能打断首次计数，若定位到的行号超出当前计数再补读一次计数，避免被旧行数钳制。
    if (located !== null && located >= deps.windowController.rowCount.value) {
      await deps.windowController.refresh();
    }
    return located;
  }

  async function focusRowById(
    rowId: string,
    opts?: {
      readonly selectFirstCell?: boolean;
      readonly columnIndex?: number;
      readonly visibleOnly?: boolean;
    }
  ): Promise<boolean> {
    const columnIndex = opts?.columnIndex ?? (opts?.selectFirstCell ? 0 : undefined);
    await refreshRowPositions();
    const located = await locateRowIndex(rowId, Boolean(opts?.visibleOnly));
    if (located === null) return false;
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

  let changedCellsRequest = 0;

  /**
   * 撤销或重做后选中被改动的格子，与常见表格软件一致：改动是连在一起的一片就选中整片，
   * 中间隔着别的行或列时只选第一格，不把没改过的格子也框进来。
   * 行已不在当前筛选结果里、列已隐藏时选区不动。
   */
  async function selectChangedCells(cells: readonly TableUndoChangedCell[]): Promise<void> {
    const request = ++changedCellsRequest;
    const { selectionState } = deps.selectionAndKeyboard;
    const before = selectionState.value.active;
    // 整行回来时没有具体的列，留在用户原来所在的列。
    const columns = [
      ...new Set(
        cells.map(({ columnId }) =>
          columnId === null
            ? (before?.columnIndex ?? 0)
            : deps.columnLayout.columnIndexById.value.get(columnId)
        )
      ),
    ].filter(index => index !== undefined);
    const rowIds = [...new Set(cells.map(cell => cell.rowId))];
    const firstRowId = rowIds[0];
    const lastRowId = rowIds[rowIds.length - 1];
    if (firstRowId === undefined || lastRowId === undefined || columns.length === 0) return;

    await refreshRowPositions();
    const first = await locateRowIndex(firstRowId, true);
    const last = lastRowId === firstRowId ? first : await locateRowIndex(lastRowId, true);
    const active = selectionState.value.active;
    // 定位期间又撤销了一次、点了别的格子或开始输入，以后来的操作为准。
    if (
      first === null ||
      request !== changedCellsRequest ||
      active?.rowId !== before?.rowId ||
      active?.columnId !== before?.columnId ||
      deps.editController.session.value
    ) {
      return;
    }
    const startCol = Math.min(...columns);
    const endCol = Math.max(...columns);
    const together =
      last !== null &&
      Math.abs(last - first) + 1 === rowIds.length &&
      endCol - startCol + 1 === columns.length;
    deps.selectionAndKeyboard.revealRange(
      together && last < first
        ? { startRow: last, startRowId: lastRowId, endRow: first, endRowId: firstRowId, startCol, endCol }
        : {
            startRow: first,
            startRowId: firstRowId,
            endRow: together ? last : first,
            endRowId: together ? lastRowId : firstRowId,
            startCol,
            endCol: together ? endCol : startCol,
          }
    );
    deps.requestCurrentWindow();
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
      const table = deps.table.value;
      const receipt = await createTableRow({
        source: deps.sourceRef.value,
        containerId: deps.containerIdRef.value,
        filter: table.filter,
        sorts: table.sorts,
        asOf: table.asOf,
        groupDateUnit: table.groupDateUnit,
        columns: deps.columns.value,
        hiddenColumns: deps.hiddenColumns?.value ?? table.hiddenColumns,
        afterRowId,
        cells,
        translate: deps.translate?.value ?? defaultGridMessageTranslate,
        openRowDetail: deps.openRowDetail,
        isActive: () => Boolean(scope?.active),
      });
      if (!receipt.ok) {
        deps.reportError(
          formatGridWriteFailure(deps.translate?.value ?? defaultGridMessageTranslate, receipt)
        );
        return false;
      }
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
    selectChangedCells,
    insertRowBelowActiveAndSelectFirstCell,
    runRecordAction,
    addingGroupKeyId,
    canAddRowInGroup,
    createRowInGroup,
  };
}

import type {
  BaseFilter,
  BaseRowQuery,
  BaseRowWindowSource,
  BaseSort,
  BaseView,
  BaseViewLayoutTarget,
  BaseViewOrder,
} from '@plugin/base/shared';
import { computed, shallowRef, type ComputedRef, type Ref } from 'vue';
import type {
  ColumnChoiceFilterChange,
  GridColumnEditSection,
  GridColumnMenuActionId,
  GridColumnMenuQueryActionId,
  GridColumnSettingCommand,
  GridOpenColumnMenu,
  GridRelationTargetState,
} from '../definitions/columnMenuTypes';
import {
  defaultGridMessageTranslate,
  resolveGridText,
  type GridTranslateFn,
} from '../definitions/gridMessages';
import type { BaseGridColumn, BaseGridRelationTargetTable } from '../definitions/gridTypes';
import { columnFormatOf, loweredRatingMax, sameColumnFormat } from '../functions/columnFormat';
import { changeColumnChoiceFilter } from '../functions/columnChoiceFilter';
import { buildColumnMenuQueryActions } from '../functions/columnMenuOptions';
import {
  buildColumnMenuActions,
  resolveColumnChoiceDisplay,
} from '../functions/gridColumnMenu';
import { applyColumnSortToOrder } from '../functions/gridViewQuery';
import { loadedRelationTarget, pendingRelationTarget } from '../functions/relationTarget';
import type { TableUndoStep } from '../functions/tableUndoStack';
import { useGridColumnEditDialog } from './useGridColumnEditDialog';
import {
  useGridColumnFormatCommit,
  type GridColumnSettingCommitResult,
} from './useGridColumnFormatCommit';
import { useGridColumnMutations } from './useGridColumnMutations';

export interface GridColumnMenuOptions {
  readonly source: Ref<BaseRowWindowSource>;
  readonly containerId: Ref<string>;
  readonly resolvedColumns: ComputedRef<readonly BaseGridColumn[]>;
  readonly hiddenColumns: ComputedRef<readonly BaseGridColumn[]>;
  readonly frozenColumnCount?: Ref<number | undefined>;
  readonly sorts?: Ref<readonly BaseSort[]>;
  /** 正在编辑的筛选（含还没保存完的），菜单里的勾选按它显示。 */
  readonly filter?: Ref<BaseView['filter'] | undefined>;
  readonly groupColumnId?: ComputedRef<string | undefined>;
  readonly onUpdateOrder?: (order: BaseViewOrder) => void;
  readonly onUpdateGroup?: (group: BaseView['group']) => void;
  readonly onUpdateFrozenColumnCount?: (count: number) => void;
  readonly onFilterByColumn?: (columnId: string) => void;
  readonly onUpdateFilter?: (filter: BaseFilter) => void;
  readonly onManageIngestSource?: (sourceId: string) => void;
  readonly onInsertColumn?: (request: {
    readonly column: BaseGridColumn;
    readonly side: 'left' | 'right';
    readonly anchorEl: HTMLElement;
  }) => void;
  readonly onColumnDuplicated?: (columnId: string) => void;
  readonly onColumnRemoved?: (columnId: string) => void;
  readonly onRecordColumnUndo?: (step: TableUndoStep) => void;
  readonly onRestoreGridFocus?: () => void;
  readonly getLayoutTarget: () => BaseViewLayoutTarget;
  readonly updateLayoutRevision: (revision: number, viewId?: string) => void;
  readonly hideColumn: (columnId: string) => Promise<boolean>;
  readonly restoreHiddenColumn: (columnId: string) => Promise<boolean>;
  readonly refreshWindow: () => void;
  readonly translate?: Ref<GridTranslateFn>;
  /** 按整张表计数（不套当前视图），评分上限调低前数超限的格用。 */
  readonly countTableRows: (query: BaseRowQuery) => Promise<number>;
  /**
   * 关联列菜单“关联到”要的目标表；不给就不出这一项。不带列 ID 时列本项目全部的表，
   * 编辑列把别的列改成关联时从中选目标。
   */
  readonly listRelationTables?: (columnId?: string) => Promise<readonly BaseGridRelationTargetTable[]>;
  /** 选中某行这一列的格（例如开启“不允许重复”失败时定位重复的行）。 */
  readonly focusCell?: (rowId: string, columnId: string) => Promise<unknown>;
  readonly readRowTitles?: (rowIds: readonly string[]) => Promise<ReadonlyMap<string, string | null>>;
  /** 打开关联列的目标表。 */
  readonly openRelationTable?: (table: BaseGridRelationTargetTable) => Promise<void>;
}

/**
 * 列头菜单：打开与关闭、菜单项生成、菜单项分派。
 * 写入通道（useGridColumnMutations）、格式提交（useGridColumnFormatCommit）与编辑列对话框
 * （useGridColumnEditDialog）各管一块，这里只把它们接起来，对外仍是一份控制器。
 */
export function useGridColumnMenu(options: GridColumnMenuOptions) {
  const getTranslate = (): GridTranslateFn =>
    options.translate?.value ?? defaultGridMessageTranslate;

  const mutations = useGridColumnMutations(options);
  const formatCommit = useGridColumnFormatCommit({ ...options, mutations });
  const editDialog = useGridColumnEditDialog({ ...options, mutations, formatCommit });

  const openMenu = shallowRef<GridOpenColumnMenu | null>(null);
  const pendingUnlockColumn = shallowRef<BaseGridColumn | null>(null);
  const unlockBusy = shallowRef(false);

  const hasColumnOperations = computed(() => Boolean(options.source.value.columnOperations));
  const hasSaveViewColumns = computed(() => Boolean(options.source.value.operations?.saveViewColumns));

  function actionsFor(column: BaseGridColumn, columnIndex: number, isTitleColumn: boolean) {
    return buildColumnMenuActions({
      column,
      columnIndex,
      isTitleColumn,
      visibleColumnCount: options.resolvedColumns.value.length,
      frozenColumnCount: options.frozenColumnCount?.value,
      hasColumnOperations: hasColumnOperations.value,
      hasSaveViewColumns: hasSaveViewColumns.value,
      canChangeFreeze: Boolean(options.onUpdateFrozenColumnCount),
      translate: getTranslate(),
    });
  }

  function queryActionsFor(column: BaseGridColumn) {
    return buildColumnMenuQueryActions({
      column,
      sorts: options.sorts?.value,
      groupColumnId: options.groupColumnId?.value,
      filter: options.filter?.value,
      translate: getTranslate(),
    });
  }

  const openMenuActions = computed(() => {
    const menu = openMenu.value;
    return menu ? actionsFor(menu.column, menu.columnIndex, menu.isTitleColumn) : [];
  });

  const openMenuQueryActions = computed(() => {
    const menu = openMenu.value;
    return menu ? queryActionsFor(menu.column) : [];
  });

  const relationTarget = shallowRef<GridRelationTargetState | null>(null);
  // 连着打开几列关联列的菜单、或读到之前菜单已关时，只认最后一次打开读到的目标表。
  let relationTargetRequest = 0;

  function closeMenu(): void {
    openMenu.value = null;
    relationTarget.value = null;
    relationTargetRequest += 1;
  }

  /** 关联列打开菜单时读它的目标表，菜单最上面写“关联到：某表”。 */
  async function loadRelationTarget(column: BaseGridColumn): Promise<void> {
    const request = ++relationTargetRequest;
    const pending = options.listRelationTables ? pendingRelationTarget(column) : null;
    relationTarget.value = pending;
    if (pending?.kind !== 'loading' || !options.listRelationTables) return;
    try {
      const tables = await options.listRelationTables(column.id);
      if (request === relationTargetRequest) relationTarget.value = loadedRelationTarget(tables);
    } catch (error) {
      if (request !== relationTargetRequest) return;
      relationTarget.value = null;
      mutations.showNotice(mutations.formatError(error), true);
    }
  }

  async function openRelationTable(table: BaseGridRelationTargetTable): Promise<void> {
    closeMenu();
    try {
      await options.openRelationTable?.(table);
    } catch (error) {
      mutations.showNotice(mutations.formatError(error), true);
    }
  }

  function resetAll(): void {
    closeMenu();
    editDialog.closeDialog();
    pendingUnlockColumn.value = null;
    mutations.clearPendingUndo();
    mutations.clearNotice();
  }

  function openColumnMenu(columnId: string, anchorEl: HTMLElement): boolean {
    const index = options.resolvedColumns.value.findIndex(col => col.id === columnId);
    if (index < 0) return false;
    const column = options.resolvedColumns.value[index];
    const isTitleColumn = index === 0;
    const hasGenerationMenu = Boolean(options.source.value.generation && column.generation);
    const hasIngestSource = Boolean(column.ingestSource);
    if (
      actionsFor(column, index, isTitleColumn).length === 0 &&
      queryActionsFor(column).length === 0 &&
      !hasGenerationMenu &&
      !hasIngestSource
    ) {
      return false;
    }

    if (
      openMenu.value?.column.id === columnId &&
      openMenu.value.anchorEl === anchorEl
    ) {
      closeMenu();
      return false;
    }
    openMenu.value = { kind: 'column', column, columnIndex: index, isTitleColumn, anchorEl };
    void loadRelationTarget(column);
    return true;
  }

  function openEditDialog(
    column: BaseGridColumn,
    focusSection: GridColumnEditSection | null = null
  ): void {
    closeMenu();
    editDialog.openEditDialog(column, focusSection);
  }

  /**
   * 菜单里直接改设置：与编辑列对话框走同一条写入（format / display）和同一种撤销步。
   * 点的是当前项（设置没变）时不写入，免得多出一步空撤销。
   */
  async function triggerSettingCommand(command: GridColumnSettingCommand): Promise<void> {
    const menu = openMenu.value;
    if (!menu) return;
    const { column } = menu;
    closeMenu();
    if (command.kind === 'editColumn') {
      openEditDialog(column, command.section);
      return;
    }
    if (command.kind === 'format') {
      if (sameColumnFormat(column.type, columnFormatOf(column.type, column.settings), command.settings)) {
        options.onRestoreGridFocus?.();
        return;
      }
      const loweredMax = loweredRatingMax(column, command.settings);
      if (loweredMax !== null) {
        let needsConfirm: boolean;
        try {
          needsConfirm = await editDialog.confirmLoweredRatingMaxFromMenu(column, command.settings, loweredMax);
        } catch (error) {
          mutations.showNotice(mutations.formatError(error), true);
          options.onRestoreGridFocus?.();
          return;
        }
        // 有格子超过新上限时已转到编辑列对话框确认，这里不写入。
        if (needsConfirm) return;
      }
      finishSettingCommit(
        await formatCommit.commitColumnFormat(column, command.settings, column.label),
        column.label
      );
      return;
    }
    if (command.choiceDisplay === resolveColumnChoiceDisplay(column)) {
      options.onRestoreGridFocus?.();
      return;
    }
    finishSettingCommit(
      await formatCommit.commitColumnDisplay(column, command.choiceDisplay, column.label),
      column.label
    );
  }

  function finishSettingCommit(committed: GridColumnSettingCommitResult, columnLabel: string): void {
    if (committed.ok) {
      mutations.finishCommittedColumnMutation(committed.result, columnLabel, committed.undoStep ? [committed.undoStep] : []);
    } else {
      mutations.showNotice(committed.message, true);
    }
    options.onRestoreGridFocus?.();
  }

  async function triggerColumnAction(action: GridColumnMenuActionId): Promise<void> {
    const menu = openMenu.value;
    if (!menu) return;
    const { column, columnIndex, anchorEl } = menu;
    closeMenu();
    if (action === 'edit') openEditDialog(column);
    else if (action === 'insertLeft') {
      options.onInsertColumn?.({ column, side: 'left', anchorEl });
    } else if (action === 'insertRight') {
      options.onInsertColumn?.({ column, side: 'right', anchorEl });
    } else if (action === 'duplicate') {
      await mutations.duplicateColumn(column);
      options.onRestoreGridFocus?.();
    } else if (action === 'freeze') {
      options.onUpdateFrozenColumnCount?.(columnIndex + 1);
      options.onRestoreGridFocus?.();
    } else if (action === 'unfreeze') {
      options.onUpdateFrozenColumnCount?.(1);
      options.onRestoreGridFocus?.();
    } else if (action === 'hide') {
      await options.hideColumn(column.id);
      options.onRestoreGridFocus?.();
    } else {
      await mutations.removeColumnDirect(column);
      options.onRestoreGridFocus?.();
    }
  }

  function triggerQueryAction(action: GridColumnMenuQueryActionId): void {
    const menu = openMenu.value;
    if (!menu) return;
    const { column } = menu;
    closeMenu();
    if (action === 'sortAsc' || action === 'sortDesc') {
      const allCols = [...options.resolvedColumns.value, ...options.hiddenColumns.value];
      const nextOrder = applyColumnSortToOrder(
        options.sorts?.value ?? [],
        column.id,
        action === 'sortAsc' ? 'asc' : 'desc',
        allCols
      );
      options.onUpdateOrder?.(nextOrder);
      options.onRestoreGridFocus?.();
      return;
    }
    if (action === 'filterBy') {
      options.onFilterByColumn?.(column.id);
      return;
    }
    if (options.groupColumnId?.value === column.id) {
      options.onUpdateGroup?.(null);
    } else {
      options.onUpdateGroup?.(
        column.type === 'date' ? { columnId: column.id, dateUnit: 'day' } : { columnId: column.id }
      );
    }
    options.onRestoreGridFocus?.();
  }

  /** 勾选要连着勾几项，菜单开着；清除后没有可接着做的事，和其他菜单动作一样关闭并把焦点还给网格。 */
  function triggerChoiceFilter(change: ColumnChoiceFilterChange): void {
    const menu = openMenu.value;
    if (!menu) return;
    options.onUpdateFilter?.(changeColumnChoiceFilter(options.filter?.value, menu.column, change));
    if (change.kind !== 'clear') return;
    closeMenu();
    options.onRestoreGridFocus?.();
  }

  async function setColumnSourceLock(column: BaseGridColumn, locked: boolean): Promise<boolean> {
    if (!column.ingestSource) return false;
    const receipt = await mutations.applyColumnMutation({
      kind: 'ingestLock',
      containerId: options.containerId.value,
      columnId: column.id,
      ...(column.tagId ? { tagId: column.tagId } : {}),
      locked,
      expectedLayoutRevision: options.getLayoutTarget().expectedLayoutRevision,
    });
    if (!receipt.ok) {
      mutations.showNotice(resolveGridText(getTranslate(), receipt.message), true);
      return false;
    }
    mutations.finishCommittedColumnMutation(receipt.result, column.label, []);
    return true;
  }

  function requestUnlockColumn(column: BaseGridColumn): void {
    if (!column.ingestSource?.locked) return;
    pendingUnlockColumn.value = column;
  }

  function triggerManageColumnSource(sourceId: string): void {
    closeMenu();
    options.onManageIngestSource?.(sourceId);
  }

  async function triggerToggleSourceLock(): Promise<void> {
    const menu = openMenu.value;
    const ingestSource = menu?.column.ingestSource;
    if (!menu || !ingestSource) return;
    const { column } = menu;
    closeMenu();
    if (ingestSource.locked) {
      pendingUnlockColumn.value = column;
      return;
    }
    await setColumnSourceLock(column, true);
    options.onRestoreGridFocus?.();
  }

  async function confirmUnlockColumn(): Promise<boolean> {
    const column = pendingUnlockColumn.value;
    if (!column || unlockBusy.value) return false;
    unlockBusy.value = true;
    try {
      const ok = await setColumnSourceLock(column, false);
      pendingUnlockColumn.value = null;
      options.onRestoreGridFocus?.();
      return ok;
    } finally {
      unlockBusy.value = false;
    }
  }

  function cancelUnlockColumn(): void {
    if (unlockBusy.value) return;
    pendingUnlockColumn.value = null;
    options.onRestoreGridFocus?.();
  }

  return {
    openMenu,
    openMenuRelationTarget: relationTarget,
    openRelationTable,
    openMenuActions,
    openMenuQueryActions,
    activeDialog: editDialog.activeDialog,
    pendingUnlockColumn,
    unlockBusy,
    pendingUndo: mutations.pendingUndo,
    notice: mutations.notice,
    undoBusy: mutations.undoBusy,
    hasColumnOperations,
    openColumnMenu,
    closeMenu,
    closeDialog: editDialog.closeDialog,
    resetAll,
    clearNotice: mutations.clearNotice,
    showNotice: mutations.showNotice,
    clearPendingUndo: mutations.clearPendingUndo,
    triggerColumnAction,
    triggerQueryAction,
    triggerChoiceFilter,
    triggerSettingCommand,
    triggerManageColumnSource,
    triggerToggleSourceLock,
    requestUnlockColumn,
    confirmUnlockColumn,
    cancelUnlockColumn,
    openEditDialog,
    updateEditDraft: editDialog.updateEditDraft,
    submitEdit: editDialog.submitEdit,
    locateDuplicateRow: editDialog.locateDuplicateRow,
    duplicateColumn: mutations.duplicateColumn,
    removeColumnDirect: mutations.removeColumnDirect,
    addOptionDraft: editDialog.addOptionDraft,
    removeOptionDraft: editDialog.removeOptionDraft,
    updateOptionDraft: editDialog.updateOptionDraft,
    moveOptionDraft: editDialog.moveOptionDraft,
    appendOptionToColumn: mutations.appendOptionToColumn,
    selectChangeTypeTarget: editDialog.selectChangeTypeTarget,
    selectRelationTarget: editDialog.selectRelationTarget,
    refreshTypePreview: editDialog.refreshTypePreview,
    undoLastColumnChange: mutations.undoLastColumnChange,
  };
}

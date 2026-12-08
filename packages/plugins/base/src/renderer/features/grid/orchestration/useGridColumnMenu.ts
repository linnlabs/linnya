import type {
  BaseChoiceDisplay,
  BaseColumnChangeResult,
  BaseColumnFormat,
  BaseColumnMutation,
  BaseColumnPreview,
  BaseColumnTypeId,
  BaseCommandReceipt,
  BaseRowWindowSource,
  BaseSort,
  BaseView,
  BaseViewLayoutTarget,
  BaseViewOrder,
} from '@plugin/base/shared';
import { computed, shallowRef, type ComputedRef, type Ref } from 'vue';
import {
  defaultGridMessageTranslate,
  formatGridMessage,
  resolveGridText,
  type GridTranslateFn,
} from '../definitions/gridMessages';
import type { BaseGridColumn } from '../definitions/gridTypes';
import type { TableUndoStep } from '../functions/tableUndoStack';
import {
  buildColumnMenuActions,
  buildColumnMenuQueryActions,
  createNextOptionDraft,
  createOptionDraftsFromColumn,
  findOptionByName,
  isChoiceDisplayColumnType,
  isFormatEditableColumnType,
  isOptionEditableColumnType,
  normalizeEditableColumnOptions,
  pickNextOptionColor,
  resolveColumnChoiceDisplay,
  type EditableColumnOptionDraft,
  type GridColumnMenuActionId,
  type GridColumnMenuQueryActionId,
  type GridOptionCategory,
  type GridOptionColor,
} from '../functions/gridColumnMenu';
import { applyColumnSortToOrder } from '../functions/gridViewQuery';

export type GridOpenColumnMenu =
  | {
      readonly kind: 'column';
      readonly column: BaseGridColumn;
      readonly columnIndex: number;
      readonly isTitleColumn: boolean;
      readonly anchorEl: HTMLElement;
    }
  | { readonly kind: 'hidden'; readonly anchorEl: HTMLElement };

export type GridActiveColumnDialog =
  | {
      readonly kind: 'edit';
      readonly column: BaseGridColumn;
      readonly draftName: string;
      readonly allowSimilarPrompt: boolean;
      readonly targetType: BaseColumnTypeId;
      readonly previewLoading: boolean;
      readonly preview: BaseColumnPreview | null;
      readonly previewStale: boolean;
      readonly drafts: readonly EditableColumnOptionDraft[];
      readonly choiceDisplay: BaseChoiceDisplay;
      readonly multiline: boolean;
      readonly decimalPlaces: number | null;
      readonly useGrouping: boolean;
      readonly prefix: string;
      readonly suffix: string;
      readonly busy: boolean;
      readonly error: string | null;
    }
  | {
      readonly kind: 'rename';
      readonly column: BaseGridColumn;
      readonly draftName: string;
      readonly allowSimilarPrompt: boolean;
      readonly busy: boolean;
      readonly error: string | null;
    }
  | {
      readonly kind: 'remove';
      readonly column: BaseGridColumn;
      readonly busy: boolean;
      readonly error: string | null;
    }
  | {
      readonly kind: 'options';
      readonly column: BaseGridColumn;
      readonly drafts: readonly EditableColumnOptionDraft[];
      readonly busy: boolean;
      readonly error: string | null;
    }
  | {
      readonly kind: 'changeType';
      readonly column: BaseGridColumn;
      readonly targetType: BaseColumnTypeId;
      readonly previewLoading: boolean;
      readonly preview: BaseColumnPreview | null;
      readonly previewStale: boolean;
      readonly busy: boolean;
      readonly error: string | null;
    }
  | {
      readonly kind: 'format';
      readonly column: BaseGridColumn;
      readonly multiline: boolean;
      readonly decimalPlaces: number | null;
      readonly useGrouping: boolean;
      readonly prefix: string;
      readonly suffix: string;
      readonly busy: boolean;
      readonly error: string | null;
    };

export interface GridColumnPendingUndo {
  readonly changeId: string;
  readonly columnLabel: string;
}

export interface GridColumnMenuNotice {
  readonly isError: boolean;
  readonly text: string;
}

export interface GridColumnMenuOptions {
  readonly source: Ref<BaseRowWindowSource>;
  readonly containerId: Ref<string>;
  readonly resolvedColumns: ComputedRef<readonly BaseGridColumn[]>;
  readonly hiddenColumns: ComputedRef<readonly BaseGridColumn[]>;
  readonly frozenColumnCount?: Ref<number | undefined>;
  readonly sorts?: Ref<readonly BaseSort[]>;
  readonly groupColumnId?: ComputedRef<string | undefined>;
  readonly onUpdateOrder?: (order: BaseViewOrder) => void;
  readonly onUpdateGroup?: (group: BaseView['group']) => void;
  readonly onUpdateFrozenColumnCount?: (count: number) => void;
  readonly onFilterByColumn?: (columnId: string) => void;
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
}

/**
 * 编排列头菜单及对应列管理对话框（改名、删除与撤回、编辑选项、改类型预览与确认、隐藏/恢复隐藏列）。
 */
export function useGridColumnMenu(options: GridColumnMenuOptions) {
  const getTranslate = (): GridTranslateFn =>
    options.translate?.value ?? defaultGridMessageTranslate;

  const openMenu = shallowRef<GridOpenColumnMenu | null>(null);
  const activeDialog = shallowRef<GridActiveColumnDialog | null>(null);
  const pendingUndo = shallowRef<GridColumnPendingUndo | null>(null);
  const notice = shallowRef<GridColumnMenuNotice | null>(null);
  const undoBusy = shallowRef(false);

  let previewGeneration = 0;
  let nextOptionDraftSeq = 0;

  const hasColumnOperations = computed(() => Boolean(options.source.value.columnOperations));
  const hasSaveViewColumns = computed(() => Boolean(options.source.value.operations?.saveViewColumns));

  const openMenuActions = computed(() => {
    const menu = openMenu.value;
    if (!menu || menu.kind !== 'column') return [];
    return buildColumnMenuActions({
      column: menu.column,
      columnIndex: menu.columnIndex,
      isTitleColumn: menu.isTitleColumn,
      visibleColumnCount: options.resolvedColumns.value.length,
      frozenColumnCount: options.frozenColumnCount?.value,
      hasColumnOperations: hasColumnOperations.value,
      hasSaveViewColumns: hasSaveViewColumns.value,
      canChangeFreeze: Boolean(options.onUpdateFrozenColumnCount),
      translate: getTranslate(),
    });
  });

  const openMenuQueryActions = computed(() => {
    const menu = openMenu.value;
    if (!menu || menu.kind !== 'column') return [];
    return buildColumnMenuQueryActions({
      column: menu.column,
      sorts: options.sorts?.value,
      groupColumnId: options.groupColumnId?.value,
      translate: getTranslate(),
    });
  });

  function formatError(error: unknown): string {
    const translate = getTranslate();
    return error instanceof Error
      ? resolveGridText(translate, error.message)
      : formatGridMessage(translate, 'base.grid.column.operationsUnavailable');
  }

  async function applyColumnMutation(
    request: BaseColumnMutation
  ): Promise<BaseCommandReceipt<BaseColumnChangeResult>> {
    const translate = getTranslate();
    const ops = options.source.value.columnOperations;
    if (!ops) {
      return {
        ok: false,
        code: 'unavailable',
        message: formatGridMessage(translate, 'base.grid.column.operationsUnavailable'),
      };
    }
    try {
      return await ops.apply(request);
    } catch (error) {
      return { ok: false, code: 'transport_error', message: formatError(error) };
    }
  }

  function extractColumnFormatSnapshot(column: BaseGridColumn): BaseColumnFormat {
    const currentSettings = column.settings ?? {};
    if (column.type === 'text') {
      return { multiline: (currentSettings.multiline ?? column.multiline) === true };
    }
    const decimals =
      typeof currentSettings.decimalPlaces === 'number'
        ? currentSettings.decimalPlaces
        : typeof column.decimalPlaces === 'number'
          ? column.decimalPlaces
          : undefined;
    return {
      ...(decimals !== undefined ? { decimalPlaces: decimals } : {}),
      useGrouping: currentSettings.useGrouping === true,
      ...(currentSettings.prefix ? { prefix: currentSettings.prefix } : {}),
      ...(currentSettings.suffix ? { suffix: currentSettings.suffix } : {}),
    };
  }

  function finishCommittedColumnMutation(
    result: BaseColumnChangeResult,
    columnLabel: string,
    undoSteps?: readonly TableUndoStep[]
  ): void {
    options.updateLayoutRevision(result.revision);
    if (options.onRecordColumnUndo) {
      if (undoSteps) {
        for (const step of undoSteps) {
          options.onRecordColumnUndo(step);
        }
      }
      pendingUndo.value = null;
    } else {
      pendingUndo.value = result.changeId ? { changeId: result.changeId, columnLabel } : null;
    }
    notice.value = null;
    activeDialog.value = null;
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

  function closeMenu(): void {
    openMenu.value = null;
  }

  function closeDialog(): void {
    previewGeneration += 1;
    activeDialog.value = null;
  }

  function resetAll(): void {
    closeMenu();
    closeDialog();
    pendingUndo.value = null;
    notice.value = null;
  }

  function openColumnMenu(columnId: string, anchorEl: HTMLElement): boolean {
    const index = options.resolvedColumns.value.findIndex(col => col.id === columnId);
    if (index < 0) return false;
    const column = options.resolvedColumns.value[index];
    const isTitleColumn = index === 0;
    const actions = buildColumnMenuActions({
      column,
      columnIndex: index,
      isTitleColumn,
      visibleColumnCount: options.resolvedColumns.value.length,
      frozenColumnCount: options.frozenColumnCount?.value,
      hasColumnOperations: hasColumnOperations.value,
      hasSaveViewColumns: hasSaveViewColumns.value,
      canChangeFreeze: Boolean(options.onUpdateFrozenColumnCount),
      translate: getTranslate(),
    });
    const queryActions = buildColumnMenuQueryActions({
      column,
      sorts: options.sorts?.value,
      groupColumnId: options.groupColumnId?.value,
      translate: getTranslate(),
    });
    const hasGenerationMenu = Boolean(options.source.value.generation && column.generation);
    if (actions.length === 0 && queryActions.length === 0 && !hasGenerationMenu) return false;

    if (
      openMenu.value?.kind === 'column' &&
      openMenu.value.column.id === columnId &&
      openMenu.value.anchorEl === anchorEl
    ) {
      closeMenu();
      return false;
    }
    openMenu.value = { kind: 'column', column, columnIndex: index, isTitleColumn, anchorEl };
    return true;
  }

  function openHiddenColumnsMenu(anchorEl: HTMLElement): boolean {
    if (!hasSaveViewColumns.value || options.hiddenColumns.value.length === 0) return false;
    if (openMenu.value?.kind === 'hidden' && openMenu.value.anchorEl === anchorEl) {
      closeMenu();
      return false;
    }
    openMenu.value = { kind: 'hidden', anchorEl };
    return true;
  }

  function openEditDialog(column: BaseGridColumn): void {
    closeMenu();
    previewGeneration += 1;
    const settings = column.settings;
    const decimalPlaces =
      typeof settings?.decimalPlaces === 'number'
        ? settings.decimalPlaces
        : typeof column.decimalPlaces === 'number'
          ? column.decimalPlaces
          : null;
    activeDialog.value = {
      kind: 'edit',
      column,
      draftName: column.label,
      allowSimilarPrompt: false,
      targetType: column.type,
      previewLoading: false,
      preview: null,
      previewStale: false,
      drafts: createOptionDraftsFromColumn(column.options),
      choiceDisplay: resolveColumnChoiceDisplay(column),
      multiline: (settings?.multiline ?? column.multiline) === true,
      decimalPlaces,
      useGrouping: settings?.useGrouping === true,
      prefix: settings?.prefix ?? '',
      suffix: settings?.suffix ?? '',
      busy: false,
      error: null,
    };
  }

  function updateEditDraft(
    patch: Partial<{
      readonly draftName: string;
      readonly choiceDisplay: BaseChoiceDisplay;
      readonly multiline: boolean;
      readonly decimalPlaces: number | null;
      readonly useGrouping: boolean;
      readonly prefix: string;
      readonly suffix: string;
    }>
  ): void {
    const dialog = activeDialog.value;
    if (!dialog || dialog.kind !== 'edit' || dialog.busy) return;
    activeDialog.value = {
      ...dialog,
      ...patch,
      ...(patch.draftName !== undefined ? { allowSimilarPrompt: false } : {}),
      error: null,
    };
  }

  function openRenameDialog(column: BaseGridColumn): void {
    closeMenu();
    activeDialog.value = {
      kind: 'rename',
      column,
      draftName: column.label,
      allowSimilarPrompt: false,
      busy: false,
      error: null,
    };
  }

  function openRemoveDialog(column: BaseGridColumn): void {
    closeMenu();
    activeDialog.value = { kind: 'remove', column, busy: false, error: null };
  }

  function openOptionsDialog(column: BaseGridColumn): void {
    closeMenu();
    activeDialog.value = {
      kind: 'options',
      column,
      drafts: createOptionDraftsFromColumn(column.options),
      busy: false,
      error: null,
    };
  }

  function openChangeTypeDialog(column: BaseGridColumn): void {
    closeMenu();
    previewGeneration += 1;
    activeDialog.value = {
      kind: 'changeType',
      column,
      targetType: column.type,
      previewLoading: false,
      preview: null,
      previewStale: false,
      busy: false,
      error: null,
    };
  }

  function openFormatDialog(column: BaseGridColumn): void {
    if (!isFormatEditableColumnType(column.type)) return;
    closeMenu();
    const settings = column.settings;
    const decimalPlaces =
      typeof settings?.decimalPlaces === 'number'
        ? settings.decimalPlaces
        : typeof column.decimalPlaces === 'number'
          ? column.decimalPlaces
          : null;
    activeDialog.value = {
      kind: 'format',
      column,
      multiline: (settings?.multiline ?? column.multiline) === true,
      decimalPlaces,
      useGrouping: settings?.useGrouping === true,
      prefix: settings?.prefix ?? '',
      suffix: settings?.suffix ?? '',
      busy: false,
      error: null,
    };
  }

  function updateFormatDraft(
    patch: Partial<{
      readonly multiline: boolean;
      readonly decimalPlaces: number | null;
      readonly useGrouping: boolean;
      readonly prefix: string;
      readonly suffix: string;
    }>
  ): void {
    const dialog = activeDialog.value;
    if (!dialog || dialog.kind !== 'format' || dialog.busy) return;
    activeDialog.value = { ...dialog, ...patch, error: null };
  }

  async function submitFormat(): Promise<boolean> {
    const dialog = activeDialog.value;
    if (!dialog || dialog.kind !== 'format' || dialog.busy) return false;
    const translate = getTranslate();
    const settings: BaseColumnFormat =
      dialog.column.type === 'text'
        ? { multiline: dialog.multiline }
        : {
            ...(dialog.decimalPlaces !== null ? { decimalPlaces: dialog.decimalPlaces } : {}),
            useGrouping: dialog.useGrouping,
            ...(dialog.prefix.length > 0 ? { prefix: dialog.prefix } : {}),
            ...(dialog.suffix.length > 0 ? { suffix: dialog.suffix } : {}),
          };

    activeDialog.value = { ...dialog, busy: true, error: null };
    const receipt = await applyColumnMutation({
      kind: 'format',
      containerId: options.containerId.value,
      columnId: dialog.column.id,
      ...(dialog.column.tagId ? { tagId: dialog.column.tagId } : {}),
      expectedLayoutRevision: options.getLayoutTarget().expectedLayoutRevision,
      settings,
    });
    if (!receipt.ok) {
      activeDialog.value = {
        ...dialog,
        busy: false,
        error: resolveGridText(translate, receipt.message),
      };
      return false;
    }
    const beforeFormat = extractColumnFormatSnapshot(dialog.column);
    finishCommittedColumnMutation(receipt.result, dialog.column.label, [
      {
        kind: 'columnFormat',
        columnId: dialog.column.id,
        columnLabel: dialog.column.label,
        ...(dialog.column.tagId ? { tagId: dialog.column.tagId } : {}),
        beforeFormat,
        afterFormat: settings,
      },
    ]);
    return true;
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
      showNotice(resolveGridText(getTranslate(), receipt.message), true);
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

  async function triggerColumnAction(action: GridColumnMenuActionId): Promise<void> {
    const menu = openMenu.value;
    if (!menu || menu.kind !== 'column') return;
    const { column, columnIndex, anchorEl } = menu;
    closeMenu();
    if (action === 'edit') openEditDialog(column);
    else if (action === 'insertLeft') {
      options.onInsertColumn?.({ column, side: 'left', anchorEl });
    } else if (action === 'insertRight') {
      options.onInsertColumn?.({ column, side: 'right', anchorEl });
    } else if (action === 'duplicate') {
      await duplicateColumn(column);
      options.onRestoreGridFocus?.();
    } else if (action === 'freeze') {
      options.onUpdateFrozenColumnCount?.(columnIndex + 1);
      options.onRestoreGridFocus?.();
    } else if (action === 'unfreeze') {
      options.onUpdateFrozenColumnCount?.(1);
      options.onRestoreGridFocus?.();
    } else if (action === 'rename') openRenameDialog(column);
    else if (action === 'format') openFormatDialog(column);
    else if (action === 'options') openOptionsDialog(column);
    else if (action === 'changeType') openChangeTypeDialog(column);
    else if (action === 'hide') {
      await options.hideColumn(column.id);
      options.onRestoreGridFocus?.();
    } else {
      await removeColumnDirect(column);
      options.onRestoreGridFocus?.();
    }
  }

  function triggerQueryAction(action: GridColumnMenuQueryActionId): void {
    const menu = openMenu.value;
    if (!menu || menu.kind !== 'column') return;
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
    if (action === 'groupBy') {
      if (options.groupColumnId?.value === column.id) {
        options.onUpdateGroup?.(null);
      } else {
        options.onUpdateGroup?.(
          column.type === 'date' ? { columnId: column.id, dateUnit: 'day' } : { columnId: column.id }
        );
      }
      options.onRestoreGridFocus?.();
    }
  }

  async function restoreHidden(columnId: string): Promise<boolean> {
    closeMenu();
    const ok = await options.restoreHiddenColumn(columnId);
    options.onRestoreGridFocus?.();
    return ok;
  }

  async function setChoiceDisplay(choiceDisplay: BaseChoiceDisplay): Promise<boolean> {
    const menu = openMenu.value;
    if (!menu || menu.kind !== 'column') return false;
    const { column } = menu;
    closeMenu();
    if (!isChoiceDisplayColumnType(column.type)) return false;
    const receipt = await applyColumnMutation({
      kind: 'display',
      containerId: options.containerId.value,
      columnId: column.id,
      ...(column.tagId ? { tagId: column.tagId } : {}),
      choiceDisplay,
      expectedLayoutRevision: options.getLayoutTarget().expectedLayoutRevision,
    });
    if (!receipt.ok) {
      showNotice(resolveGridText(getTranslate(), receipt.message), true);
      return false;
    }
    const beforeDisplay = resolveColumnChoiceDisplay(column);
    finishCommittedColumnMutation(receipt.result, column.label, [
      {
        kind: 'columnDisplay',
        columnId: column.id,
        columnLabel: column.label,
        ...(column.tagId ? { tagId: column.tagId } : {}),
        beforeDisplay,
        afterDisplay: choiceDisplay,
      },
    ]);
    return true;
  }

  // ---------- 改名 ----------
  function setRenameDraft(nextName: string): void {
    const dialog = activeDialog.value;
    if (!dialog || dialog.kind !== 'rename' || dialog.busy) return;
    activeDialog.value = {
      ...dialog,
      draftName: nextName,
      allowSimilarPrompt: false,
      error: null,
    };
  }

  async function submitRename(allowSimilar = false): Promise<boolean> {
    const dialog = activeDialog.value;
    if (!dialog || dialog.kind !== 'rename' || dialog.busy) return false;
    const translate = getTranslate();
    const trimmed = dialog.draftName.trim();
    if (!trimmed) {
      activeDialog.value = {
        ...dialog,
        error: formatGridMessage(translate, 'base.grid.column.renameEmpty'),
      };
      return false;
    }

    activeDialog.value = { ...dialog, busy: true, error: null };
    const receipt = await applyColumnMutation({
      kind: 'rename',
      containerId: options.containerId.value,
      columnId: dialog.column.id,
      ...(dialog.column.tagId ? { tagId: dialog.column.tagId } : {}),
      name: trimmed,
      ...(allowSimilar ? { allowSimilar: true } : {}),
      expectedLayoutRevision: options.getLayoutTarget().expectedLayoutRevision,
    });
    if (!receipt.ok) {
      activeDialog.value = {
        ...dialog,
        busy: false,
        allowSimilarPrompt: receipt.code === 'similar_name',
        error: resolveGridText(translate, receipt.message),
      };
      return false;
    }
    const undoSteps: TableUndoStep[] = receipt.result.changeId
      ? [
          {
            kind: 'columnChange',
            columnId: dialog.column.id,
            columnLabel: trimmed,
            ...(dialog.column.tagId ? { tagId: dialog.column.tagId } : {}),
            changeId: receipt.result.changeId,
            operation: 'rename',
          },
        ]
      : [];
    finishCommittedColumnMutation(receipt.result, trimmed, undoSteps);
    return true;
  }

  // ---------- 删除列 ----------
  async function submitRemove(): Promise<boolean> {
    const dialog = activeDialog.value;
    if (!dialog || dialog.kind !== 'remove' || dialog.busy) return false;
    activeDialog.value = { ...dialog, busy: true, error: null };
    const receipt = await applyColumnMutation({
      kind: 'remove',
      containerId: options.containerId.value,
      columnId: dialog.column.id,
      ...(dialog.column.tagId ? { tagId: dialog.column.tagId } : {}),
      expectedLayoutRevision: options.getLayoutTarget().expectedLayoutRevision,
    });
    if (!receipt.ok) {
      activeDialog.value = {
        ...dialog,
        busy: false,
        error: resolveGridText(getTranslate(), receipt.message),
      };
      return false;
    }
    const undoSteps: TableUndoStep[] = receipt.result.changeId
      ? [
          {
            kind: 'columnChange',
            columnId: dialog.column.id,
            columnLabel: dialog.column.label,
            ...(dialog.column.tagId ? { tagId: dialog.column.tagId } : {}),
            changeId: receipt.result.changeId,
            operation: 'remove',
          },
        ]
      : [];
    options.onColumnRemoved?.(dialog.column.id);
    finishCommittedColumnMutation(receipt.result, dialog.column.label, undoSteps);
    return true;
  }

  // ---------- 编辑选项（兼容独立 options 对话框与统一 edit 对话框）----------
  function addOptionDraft(): void {
    const dialog = activeDialog.value;
    if (!dialog || (dialog.kind !== 'options' && dialog.kind !== 'edit') || dialog.busy) return;
    nextOptionDraftSeq += 1;
    const colType = isOptionEditableColumnType(dialog.column.type) ? dialog.column.type : 'select';
    activeDialog.value = {
      ...dialog,
      drafts: [
        ...dialog.drafts,
        createNextOptionDraft(dialog.drafts, colType, `new:${nextOptionDraftSeq}`),
      ],
      error: null,
    };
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

  function removeOptionDraft(key: string): void {
    const dialog = activeDialog.value;
    if (!dialog || (dialog.kind !== 'options' && dialog.kind !== 'edit') || dialog.busy) return;
    activeDialog.value = {
      ...dialog,
      drafts: dialog.drafts.filter(item => item.key !== key),
      error: null,
    };
  }

  function updateOptionDraft(
    key: string,
    patch: Partial<{
      readonly name: string;
      readonly category: GridOptionCategory | '';
      readonly color: GridOptionColor | '';
    }>
  ): void {
    const dialog = activeDialog.value;
    if (!dialog || (dialog.kind !== 'options' && dialog.kind !== 'edit') || dialog.busy) return;
    activeDialog.value = {
      ...dialog,
      drafts: dialog.drafts.map(item => (item.key === key ? { ...item, ...patch } : item)),
      error: null,
    };
  }

  function moveOptionDraft(index: number, delta: -1 | 1): void {
    const dialog = activeDialog.value;
    if (!dialog || (dialog.kind !== 'options' && dialog.kind !== 'edit') || dialog.busy) return;
    const nextIndex = index + delta;
    if (nextIndex < 0 || nextIndex >= dialog.drafts.length) return;
    const nextDrafts = dialog.drafts.slice();
    const [moved] = nextDrafts.splice(index, 1);
    nextDrafts.splice(nextIndex, 0, moved);
    activeDialog.value = { ...dialog, drafts: nextDrafts, error: null };
  }

  async function submitOptions(): Promise<boolean> {
    const dialog = activeDialog.value;
    if (!dialog || dialog.kind !== 'options' || dialog.busy) return false;
    const translate = getTranslate();
    const normalized = normalizeEditableColumnOptions(dialog.drafts, translate);
    if (!normalized.ok) {
      activeDialog.value = { ...dialog, error: normalized.message };
      return false;
    }

    activeDialog.value = { ...dialog, busy: true, error: null };
    const receipt = await applyColumnMutation({
      kind: 'options',
      containerId: options.containerId.value,
      columnId: dialog.column.id,
      ...(dialog.column.tagId ? { tagId: dialog.column.tagId } : {}),
      options: normalized.options,
      expectedLayoutRevision: options.getLayoutTarget().expectedLayoutRevision,
    });
    if (!receipt.ok) {
      activeDialog.value = {
        ...dialog,
        busy: false,
        error: resolveGridText(translate, receipt.message),
      };
      return false;
    }
    const undoSteps: TableUndoStep[] = receipt.result.changeId
      ? [
          {
            kind: 'columnChange',
            columnId: dialog.column.id,
            columnLabel: dialog.column.label,
            ...(dialog.column.tagId ? { tagId: dialog.column.tagId } : {}),
            changeId: receipt.result.changeId,
            operation: 'options',
          },
        ]
      : [];
    finishCommittedColumnMutation(receipt.result, dialog.column.label, undoSteps);
    return true;
  }

  // ---------- 改类型（兼容独立 changeType 对话框与统一 edit 对话框）----------
  async function requestTypePreview(
    column: BaseGridColumn,
    targetType: BaseColumnTypeId,
    opts?: { readonly preserveStaleNotice?: boolean }
  ): Promise<boolean> {
    const translate = getTranslate();
    const ops = options.source.value.columnOperations;
    const current = activeDialog.value;
    if (!current || (current.kind !== 'changeType' && current.kind !== 'edit')) return false;
    if (!ops) {
      activeDialog.value = {
        ...current,
        previewLoading: false,
        preview: null,
        error: formatGridMessage(translate, 'base.grid.column.operationsUnavailable'),
      };
      return false;
    }

    const myGeneration = ++previewGeneration;
    activeDialog.value = {
      ...current,
      targetType,
      previewLoading: true,
      preview: null,
      previewStale: opts?.preserveStaleNotice ? current.previewStale : false,
      error: opts?.preserveStaleNotice ? current.error : null,
    };

    try {
      const receipt = await ops.previewType({
        containerId: options.containerId.value,
        columnId: column.id,
        ...(column.tagId ? { tagId: column.tagId } : {}),
        type: targetType,
      });
      if (myGeneration !== previewGeneration) return false;
      const latest = activeDialog.value;
      if (!latest || (latest.kind !== 'changeType' && latest.kind !== 'edit')) return false;
      if (!receipt.ok) {
        activeDialog.value = {
          ...latest,
          previewLoading: false,
          preview: null,
          error: resolveGridText(translate, receipt.message),
        };
        return false;
      }
      activeDialog.value = {
        ...latest,
        previewLoading: false,
        preview: receipt.result,
        error: opts?.preserveStaleNotice ? latest.error : null,
      };
      return true;
    } catch (error) {
      if (myGeneration !== previewGeneration) return false;
      const latest = activeDialog.value;
      if (!latest || (latest.kind !== 'changeType' && latest.kind !== 'edit')) return false;
      activeDialog.value = {
        ...latest,
        previewLoading: false,
        preview: null,
        error: formatError(error),
      };
      return false;
    }
  }

  async function selectChangeTypeTarget(targetType: BaseColumnTypeId): Promise<void> {
    const dialog = activeDialog.value;
    if (!dialog || (dialog.kind !== 'changeType' && dialog.kind !== 'edit') || dialog.busy) return;
    if (targetType === dialog.column.type) {
      previewGeneration += 1;
      activeDialog.value = {
        ...dialog,
        targetType,
        previewLoading: false,
        preview: null,
        previewStale: false,
        error: null,
      };
      return;
    }
    await requestTypePreview(dialog.column, targetType);
  }

  async function refreshTypePreview(): Promise<boolean> {
    const dialog = activeDialog.value;
    if (!dialog || (dialog.kind !== 'changeType' && dialog.kind !== 'edit') || dialog.busy) {
      return false;
    }
    if (dialog.targetType === dialog.column.type) return false;
    return requestTypePreview(dialog.column, dialog.targetType);
  }

  async function submitEdit(allowSimilar = false): Promise<boolean> {
    const dialog = activeDialog.value;
    if (!dialog || dialog.kind !== 'edit' || dialog.busy || dialog.previewLoading) return false;
    const translate = getTranslate();
    const trimmedName = dialog.draftName.trim();
    if (!trimmedName) {
      activeDialog.value = {
        ...dialog,
        error: formatGridMessage(translate, 'base.grid.column.renameEmpty'),
      };
      return false;
    }

    const col = dialog.column;
    const nameChanged = trimmedName !== col.label;
    const typeChanged = dialog.targetType !== col.type;

    if (typeChanged && (!dialog.preview || dialog.preview.type !== dialog.targetType)) {
      await requestTypePreview(col, dialog.targetType);
      return false;
    }

    let nextFormat: BaseColumnFormat | null = null;
    if (!typeChanged && isFormatEditableColumnType(col.type)) {
      const currentSettings = col.settings ?? {};
      const currentMultiline = (currentSettings.multiline ?? col.multiline) === true;
      const currentDecimals =
        typeof currentSettings.decimalPlaces === 'number'
          ? currentSettings.decimalPlaces
          : typeof col.decimalPlaces === 'number'
            ? col.decimalPlaces
            : null;
      const currentGrouping = currentSettings.useGrouping === true;
      const currentPrefix = currentSettings.prefix ?? '';
      const currentSuffix = currentSettings.suffix ?? '';
      if (col.type === 'text' && dialog.multiline !== currentMultiline) {
        nextFormat = { multiline: dialog.multiline };
      } else if (
        col.type === 'number' &&
        (dialog.decimalPlaces !== currentDecimals ||
          dialog.useGrouping !== currentGrouping ||
          dialog.prefix !== currentPrefix ||
          dialog.suffix !== currentSuffix)
      ) {
        nextFormat = {
          ...(dialog.decimalPlaces !== null ? { decimalPlaces: dialog.decimalPlaces } : {}),
          useGrouping: dialog.useGrouping,
          ...(dialog.prefix.length > 0 ? { prefix: dialog.prefix } : {}),
          ...(dialog.suffix.length > 0 ? { suffix: dialog.suffix } : {}),
        };
      }
    }

    const displayChanged =
      !typeChanged &&
      isChoiceDisplayColumnType(col.type) &&
      dialog.choiceDisplay !== resolveColumnChoiceDisplay(col);

    let normalizedOptions: readonly import('@plugin/base/shared').BaseColumnOption[] | null = null;
    if (!typeChanged && isOptionEditableColumnType(col.type)) {
      const initialDrafts = createOptionDraftsFromColumn(col.options);
      const optionsChanged =
        dialog.drafts.length !== initialDrafts.length ||
        dialog.drafts.some((d, i) => {
          const orig = initialDrafts[i];
          return (
            !orig ||
            d.id !== orig.id ||
            d.name.trim() !== orig.name ||
            d.category !== orig.category ||
            d.color !== orig.color
          );
        });
      if (optionsChanged) {
        const normalized = normalizeEditableColumnOptions(dialog.drafts, translate);
        if (!normalized.ok) {
          activeDialog.value = { ...dialog, error: normalized.message };
          return false;
        }
        normalizedOptions = normalized.options;
      }
    }

    if (!typeChanged && !nameChanged && !nextFormat && !displayChanged && !normalizedOptions) {
      activeDialog.value = null;
      return true;
    }

    activeDialog.value = { ...dialog, busy: true, previewStale: false, error: null };
    let latestResult: BaseColumnChangeResult | null = null;
    let lastUndoChangeId: string | null = null;
    const recordedUndoSteps: TableUndoStep[] = [];
    const beforeFormatSnapshot = extractColumnFormatSnapshot(col);
    const beforeDisplaySnapshot = resolveColumnChoiceDisplay(col);
    let currentColumn = col;

    // 1. 若修改类型，优先执行 confirm 以使用预览对应的 expectedLayoutRevision。
    if (typeChanged && dialog.preview) {
      const receipt = await applyColumnMutation({
        kind: 'confirm',
        containerId: options.containerId.value,
        columnId: currentColumn.id,
        ...(currentColumn.tagId ? { tagId: currentColumn.tagId } : {}),
        type: dialog.targetType,
        confirmation: dialog.preview,
        expectedLayoutRevision: dialog.preview.expectedLayoutRevision,
      });
      if (!receipt.ok) {
        if (receipt.code === 'preview_stale') {
          activeDialog.value = {
            ...dialog,
            busy: false,
            preview: null,
            previewStale: true,
            error: formatGridMessage(translate, 'base.grid.column.changeTypeStale'),
          };
          await requestTypePreview(currentColumn, dialog.targetType, {
            preserveStaleNotice: true,
          });
          return false;
        }
        activeDialog.value = {
          ...dialog,
          busy: false,
          error: resolveGridText(translate, receipt.message),
        };
        return false;
      }
      options.updateLayoutRevision(receipt.result.revision);
      latestResult = receipt.result;
      if (receipt.result.changeId) {
        lastUndoChangeId = receipt.result.changeId;
        recordedUndoSteps.push({
          kind: 'columnChange',
          columnId: currentColumn.id,
          columnLabel: currentColumn.label,
          ...(currentColumn.tagId ? { tagId: currentColumn.tagId } : {}),
          changeId: receipt.result.changeId,
          operation: 'changeType',
        });
      }
      currentColumn = { ...currentColumn, type: dialog.targetType };
    }

    // 2. 重命名
    if (nameChanged) {
      const receipt = await applyColumnMutation({
        kind: 'rename',
        containerId: options.containerId.value,
        columnId: currentColumn.id,
        ...(currentColumn.tagId ? { tagId: currentColumn.tagId } : {}),
        name: trimmedName,
        ...(allowSimilar ? { allowSimilar: true } : {}),
        expectedLayoutRevision: options.getLayoutTarget().expectedLayoutRevision,
      });
      if (!receipt.ok) {
        activeDialog.value = {
          ...dialog,
          column: currentColumn,
          busy: false,
          allowSimilarPrompt: receipt.code === 'similar_name',
          error: resolveGridText(translate, receipt.message),
        };
        return false;
      }
      options.updateLayoutRevision(receipt.result.revision);
      latestResult = receipt.result;
      if (receipt.result.changeId) {
        lastUndoChangeId = receipt.result.changeId;
        recordedUndoSteps.push({
          kind: 'columnChange',
          columnId: currentColumn.id,
          columnLabel: trimmedName,
          ...(currentColumn.tagId ? { tagId: currentColumn.tagId } : {}),
          changeId: receipt.result.changeId,
          operation: 'rename',
        });
      }
      currentColumn = { ...currentColumn, label: trimmedName };
    }

    // 3. 格式
    if (nextFormat) {
      const receipt = await applyColumnMutation({
        kind: 'format',
        containerId: options.containerId.value,
        columnId: currentColumn.id,
        ...(currentColumn.tagId ? { tagId: currentColumn.tagId } : {}),
        expectedLayoutRevision: options.getLayoutTarget().expectedLayoutRevision,
        settings: nextFormat,
      });
      if (!receipt.ok) {
        activeDialog.value = {
          ...dialog,
          column: currentColumn,
          busy: false,
          error: resolveGridText(translate, receipt.message),
        };
        return false;
      }
      options.updateLayoutRevision(receipt.result.revision);
      latestResult = receipt.result;
      recordedUndoSteps.push({
        kind: 'columnFormat',
        columnId: currentColumn.id,
        columnLabel: trimmedName,
        ...(currentColumn.tagId ? { tagId: currentColumn.tagId } : {}),
        beforeFormat: beforeFormatSnapshot,
        afterFormat: nextFormat,
      });
    }

    // 4. 选项显示方式
    if (displayChanged) {
      const receipt = await applyColumnMutation({
        kind: 'display',
        containerId: options.containerId.value,
        columnId: currentColumn.id,
        ...(currentColumn.tagId ? { tagId: currentColumn.tagId } : {}),
        choiceDisplay: dialog.choiceDisplay,
        expectedLayoutRevision: options.getLayoutTarget().expectedLayoutRevision,
      });
      if (!receipt.ok) {
        activeDialog.value = {
          ...dialog,
          column: currentColumn,
          busy: false,
          error: resolveGridText(translate, receipt.message),
        };
        return false;
      }
      options.updateLayoutRevision(receipt.result.revision);
      latestResult = receipt.result;
      recordedUndoSteps.push({
        kind: 'columnDisplay',
        columnId: currentColumn.id,
        columnLabel: trimmedName,
        ...(currentColumn.tagId ? { tagId: currentColumn.tagId } : {}),
        beforeDisplay: beforeDisplaySnapshot,
        afterDisplay: dialog.choiceDisplay,
      });
    }

    // 5. 选项列表
    if (normalizedOptions) {
      const receipt = await applyColumnMutation({
        kind: 'options',
        containerId: options.containerId.value,
        columnId: currentColumn.id,
        ...(currentColumn.tagId ? { tagId: currentColumn.tagId } : {}),
        options: normalizedOptions,
        expectedLayoutRevision: options.getLayoutTarget().expectedLayoutRevision,
      });
      if (!receipt.ok) {
        activeDialog.value = {
          ...dialog,
          column: currentColumn,
          busy: false,
          error: resolveGridText(translate, receipt.message),
        };
        return false;
      }
      options.updateLayoutRevision(receipt.result.revision);
      latestResult = receipt.result;
      if (receipt.result.changeId) {
        lastUndoChangeId = receipt.result.changeId;
        recordedUndoSteps.push({
          kind: 'columnChange',
          columnId: currentColumn.id,
          columnLabel: trimmedName,
          ...(currentColumn.tagId ? { tagId: currentColumn.tagId } : {}),
          changeId: receipt.result.changeId,
          operation: 'options',
        });
      }
    }

    if (latestResult) {
      finishCommittedColumnMutation(
        { ...latestResult, changeId: lastUndoChangeId },
        trimmedName,
        recordedUndoSteps
      );
    } else {
      activeDialog.value = null;
    }
    return true;
  }

  async function confirmTypeChange(): Promise<boolean> {
    const dialog = activeDialog.value;
    if (!dialog || dialog.kind !== 'changeType' || dialog.busy || dialog.previewLoading) {
      return false;
    }
    const translate = getTranslate();
    if (dialog.targetType === dialog.column.type) {
      activeDialog.value = {
        ...dialog,
        error: formatGridMessage(translate, 'base.grid.column.changeTypeSameType'),
      };
      return false;
    }
    const preview = dialog.preview;
    if (!preview || preview.type !== dialog.targetType) {
      await requestTypePreview(dialog.column, dialog.targetType);
      return false;
    }

    activeDialog.value = { ...dialog, busy: true, previewStale: false, error: null };
    const receipt = await applyColumnMutation({
      kind: 'confirm',
      containerId: options.containerId.value,
      columnId: dialog.column.id,
      ...(dialog.column.tagId ? { tagId: dialog.column.tagId } : {}),
      type: dialog.targetType,
      confirmation: preview,
      expectedLayoutRevision: preview.expectedLayoutRevision,
    });

    if (!receipt.ok) {
      if (receipt.code === 'preview_stale') {
        activeDialog.value = {
          ...dialog,
          busy: false,
          preview: null,
          previewStale: true,
          error: formatGridMessage(translate, 'base.grid.column.changeTypeStale'),
        };
        await requestTypePreview(dialog.column, dialog.targetType, {
          preserveStaleNotice: true,
        });
        return false;
      }
      activeDialog.value = {
        ...dialog,
        busy: false,
        error: resolveGridText(translate, receipt.message),
      };
      return false;
    }

    const undoSteps: TableUndoStep[] = receipt.result.changeId
      ? [
          {
            kind: 'columnChange',
            columnId: dialog.column.id,
            columnLabel: dialog.column.label,
            ...(dialog.column.tagId ? { tagId: dialog.column.tagId } : {}),
            changeId: receipt.result.changeId,
            operation: 'changeType',
          },
        ]
      : [];
    finishCommittedColumnMutation(receipt.result, dialog.column.label, undoSteps);
    return true;
  }

  // ---------- 撤回最近一次列变更 ----------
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
          receipt.code === 'undo_conflict' && !receipt.message.trim()
            ? formatGridMessage(translate, 'base.grid.column.undoConflictFallback')
            : resolveGridText(translate, receipt.message);
        notice.value = { isError: true, text: message };
        return false;
      }
      options.updateLayoutRevision(receipt.result.revision);
      pendingUndo.value = null;
      notice.value = null;
      options.refreshWindow();
      return true;
    } finally {
      undoBusy.value = false;
    }
  }

  return {
    openMenu,
    openMenuActions,
    openMenuQueryActions,
    activeDialog,
    pendingUndo,
    notice,
    undoBusy,
    hasColumnOperations,
    openColumnMenu,
    openHiddenColumnsMenu,
    closeMenu,
    closeDialog,
    resetAll,
    clearNotice,
    showNotice,
    clearPendingUndo,
    triggerColumnAction,
    triggerQueryAction,
    setChoiceDisplay,
    restoreHidden,
    openEditDialog,
    updateEditDraft,
    submitEdit,
    duplicateColumn,
    openRenameDialog,
    openFormatDialog,
    openRemoveDialog,
    openOptionsDialog,
    openChangeTypeDialog,
    setRenameDraft,
    updateFormatDraft,
    submitFormat,
    submitRename,
    submitRemove,
    addOptionDraft,
    removeOptionDraft,
    updateOptionDraft,
    moveOptionDraft,
    submitOptions,
    appendOptionToColumn,
    selectChangeTypeTarget,
    refreshTypePreview,
    confirmTypeChange,
    undoLastColumnChange,
  };
}

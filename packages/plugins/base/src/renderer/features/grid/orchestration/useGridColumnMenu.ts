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
      readonly isTitleColumn: boolean;
      readonly anchorEl: HTMLElement;
    }
  | { readonly kind: 'hidden'; readonly anchorEl: HTMLElement };

export type GridActiveColumnDialog =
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
  readonly sorts?: Ref<readonly BaseSort[]>;
  readonly groupColumnId?: ComputedRef<string | undefined>;
  readonly onUpdateOrder?: (order: BaseViewOrder) => void;
  readonly onUpdateGroup?: (group: BaseView['group']) => void;
  readonly onFilterByColumn?: (columnId: string) => void;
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
      isTitleColumn: menu.isTitleColumn,
      visibleColumnCount: options.resolvedColumns.value.length,
      hasColumnOperations: hasColumnOperations.value,
      hasSaveViewColumns: hasSaveViewColumns.value,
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

  function finishCommittedColumnMutation(
    result: BaseColumnChangeResult,
    columnLabel: string
  ): void {
    options.updateLayoutRevision(result.revision);
    pendingUndo.value = result.changeId ? { changeId: result.changeId, columnLabel } : null;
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
      isTitleColumn,
      visibleColumnCount: options.resolvedColumns.value.length,
      hasColumnOperations: hasColumnOperations.value,
      hasSaveViewColumns: hasSaveViewColumns.value,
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
    openMenu.value = { kind: 'column', column, isTitleColumn, anchorEl };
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
    finishCommittedColumnMutation(receipt.result, dialog.column.label);
    return true;
  }

  async function triggerColumnAction(action: GridColumnMenuActionId): Promise<void> {
    const menu = openMenu.value;
    if (!menu || menu.kind !== 'column') return;
    const { column } = menu;
    closeMenu();
    if (action === 'rename') openRenameDialog(column);
    else if (action === 'format') openFormatDialog(column);
    else if (action === 'options') openOptionsDialog(column);
    else if (action === 'changeType') openChangeTypeDialog(column);
    else if (action === 'hide') await options.hideColumn(column.id);
    else openRemoveDialog(column);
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
    }
  }

  async function restoreHidden(columnId: string): Promise<boolean> {
    closeMenu();
    return options.restoreHiddenColumn(columnId);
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
    finishCommittedColumnMutation(receipt.result, column.label);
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
    finishCommittedColumnMutation(receipt.result, trimmed);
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
    finishCommittedColumnMutation(receipt.result, dialog.column.label);
    return true;
  }

  // ---------- 编辑选项 ----------
  function addOptionDraft(): void {
    const dialog = activeDialog.value;
    if (!dialog || dialog.kind !== 'options' || dialog.busy) return;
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
    if (!dialog || dialog.kind !== 'options' || dialog.busy) return;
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
    if (!dialog || dialog.kind !== 'options' || dialog.busy) return;
    activeDialog.value = {
      ...dialog,
      drafts: dialog.drafts.map(item => (item.key === key ? { ...item, ...patch } : item)),
      error: null,
    };
  }

  function moveOptionDraft(index: number, delta: -1 | 1): void {
    const dialog = activeDialog.value;
    if (!dialog || dialog.kind !== 'options' || dialog.busy) return;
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
    finishCommittedColumnMutation(receipt.result, dialog.column.label);
    return true;
  }

  // ---------- 改类型（先预览影响与清空数，再确认；preview_stale 自动重新预览）----------
  async function requestTypePreview(
    column: BaseGridColumn,
    targetType: BaseColumnTypeId,
    opts?: { readonly preserveStaleNotice?: boolean }
  ): Promise<boolean> {
    const translate = getTranslate();
    const ops = options.source.value.columnOperations;
    const current = activeDialog.value;
    if (!current || current.kind !== 'changeType') return false;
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
      if (!latest || latest.kind !== 'changeType') return false;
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
      if (!latest || latest.kind !== 'changeType') return false;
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
    if (!dialog || dialog.kind !== 'changeType' || dialog.busy) return;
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
    if (!dialog || dialog.kind !== 'changeType' || dialog.busy) return false;
    if (dialog.targetType === dialog.column.type) return false;
    return requestTypePreview(dialog.column, dialog.targetType);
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
        // 预览已过期：保留弹窗，先提示用户变化并自动重新预览最新影响数与清空数，待用户复核后再次确认。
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
    finishCommittedColumnMutation(receipt.result, dialog.column.label);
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
        notice.value = { isError: true, text: resolveGridText(translate, receipt.message) };
        return false;
      }
      options.updateLayoutRevision(receipt.result.revision);
      pendingUndo.value = null;
      notice.value = {
        isError: false,
        text: formatGridMessage(translate, 'base.grid.column.undoDone'),
      };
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

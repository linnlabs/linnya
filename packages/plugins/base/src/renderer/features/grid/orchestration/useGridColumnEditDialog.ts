import {
  supportsUniqueValues,
  type BaseChoiceDisplay,
  type BaseColumnChangeResult,
  type BaseColumnFormat,
  type BaseColumnOptionInput,
  type BaseColumnPreview,
  type BaseCommandReceipt,
  type BaseRowQuery,
  type BaseRowWindowSource,
  type BaseViewLayoutTarget,
} from '@plugin/base/shared';
import { shallowRef, type Ref } from 'vue';
import {
  defaultGridMessageTranslate,
  formatGridMessage,
  resolveGridText,
  type GridTranslateFn,
} from '../definitions/gridMessages';
import type {
  GridColumnEditSection,
  GridRelationTargetState,
} from '../definitions/columnMenuTypes';
import type { BaseGridColumn, BaseGridRelationTargetTable } from '../definitions/gridTypes';
import {
  loadedRelationTarget,
  pendingRelationTarget,
  relationTargetRequest,
} from '../functions/relationTarget';
import {
  columnFormatDraftOf,
  editedColumnFormat,
  loweredRatingMax,
  ratingsAboveQuery,
  type ColumnFormatDraft,
} from '../functions/columnFormat';
import {
  createNextOptionDraft,
  createOptionDraftsFromColumn,
  isChoiceDisplayColumnType,
  isOptionEditableColumnType,
  normalizeEditableColumnOptions,
  resolveColumnChoiceDisplay,
  type EditableColumnOptionDraft,
  type GridDraftOptionCategory,
  type GridOptionColor,
} from '../functions/gridColumnMenu';
import { gridColumnOf } from '../functions/gridColumnOf';
import type { TableUndoStep } from '../functions/tableUndoStack';
import {
  columnKindOf,
  columnKindTarget,
  columnOptionsForEditing,
  formatTaskColumnFailure,
  previewMatchesKind,
  type GridColumnKind,
} from '../functions/taskColumns';
import type { GridColumnFormatCommit } from './useGridColumnFormatCommit';
import type { GridColumnMutations } from './useGridColumnMutations';

export interface GridActiveColumnDialog extends ColumnFormatDraft {
  readonly kind: 'edit';
  readonly column: BaseGridColumn;
  /** 从菜单的“更多格式…”“编辑选项…”等进来时，打开后直接滚到并聚焦这一节。 */
  readonly focusSection: GridColumnEditSection | null;
  readonly draftName: string;
  readonly allowSimilarPrompt: boolean;
  /** 选中的类型；任务列是九种任务列之一，落到布局里是显示类型加任务用途。 */
  readonly targetKind: GridColumnKind;
  readonly previewLoading: boolean;
  readonly preview: BaseColumnPreview | null;
  readonly previewStale: boolean;
  readonly drafts: readonly EditableColumnOptionDraft[];
  readonly choiceDisplay: BaseChoiceDisplay;
  /** 关联列关联到哪张表，对话框里只读显示；不是关联列为 null。 */
  readonly relationTarget: GridRelationTargetState | null;
  /** 把别的列改成关联时选的目标；目标类型不是关联时为 null。 */
  readonly relationChoice: GridRelationChoice | null;
  /**
   * 评分上限调低时数过的超限格数。草稿里的上限与它一致时对话框显示提示，再点保存才写入；
   * 改了上限就要重新数。
   */
  readonly ratingCap: GridRatingCapCheck | null;
  /** 开关的草稿。验收列总是 false 且不可改，见 BaseGridColumn.agentLock。 */
  readonly agentEditable: boolean;
  /** 绑定了数据来源时的修改锁定开关草稿；独立于 agentEditable。 */
  readonly sourceLocked?: boolean;
  /** “不允许重复”的草稿；类型不支持或是生成列时对话框不显示开关。 */
  readonly unique: boolean;
  /** 开启“不允许重复”时后端找到的重复值；对话框按它列出重复的值和行。 */
  readonly uniqueDuplicates: GridUniqueDuplicates | null;
  /**
   * 重复值所在行的标题（行 ID → 标题，标题列为空时是 null）。失败后另读，读到前列表只显示值；
   * 后端样本只带行 ID，没有标题。
   */
  readonly uniqueDuplicateTitles: ReadonlyMap<string, string | null> | null;
  readonly busy: boolean;
  readonly error: string | null;
}

/**
 * 改成关联列时的目标选择。与新建关系列同一条规则：选一张表或不限目标，二选一才能保存。
 * 已经是关联列的改目标会改数据含义，不在这里。
 */
export interface GridRelationChoice {
  /** 本项目的表；还在读时为 null。 */
  readonly tables: readonly BaseGridRelationTargetTable[] | null;
  /** 选择器的取值：空串表示没选，其余见 relationTargetRequest。 */
  readonly value: string;
}

export type GridUniqueDuplicates = NonNullable<
  Extract<BaseCommandReceipt<unknown>, { readonly ok: false }>['duplicates']
>;

export interface GridRatingCapCheck {
  readonly ratingMax: number;
  readonly overCount: number;
}

export type GridColumnEditDraftPatch = Partial<
  ColumnFormatDraft & {
    readonly draftName: string;
    readonly choiceDisplay: BaseChoiceDisplay;
    readonly agentEditable: boolean;
    readonly sourceLocked: boolean;
    readonly unique: boolean;
  }
>;

export interface GridColumnEditDialogOptions {
  readonly source: Ref<BaseRowWindowSource>;
  readonly containerId: Ref<string>;
  readonly mutations: Pick<
    GridColumnMutations,
    'applyColumnMutation' | 'finishCommittedColumnMutation' | 'formatError'
  >;
  readonly formatCommit: GridColumnFormatCommit;
  readonly getLayoutTarget: () => BaseViewLayoutTarget;
  readonly updateLayoutRevision: (revision: number, viewId?: string) => void;
  readonly translate?: Ref<GridTranslateFn>;
  /**
   * 按整张表计数，不套当前视图的筛选。不能用 source.count：页面数据源会把查询换成当前视图的条件。
   */
  readonly countTableRows: (query: BaseRowQuery) => Promise<number>;
  /**
   * 读关联列的目标表；不给时对话框里不出“关联到”，改成关联时只能选不限目标。
   * 不带列 ID 时列本项目全部的表。
   */
  readonly listRelationTables?: (columnId?: string) => Promise<readonly BaseGridRelationTargetTable[]>;
  /** 选中某行这一列的格；不给时重复值列表不能定位。 */
  readonly focusCell?: (rowId: string, columnId: string) => Promise<unknown>;
  /** 按整张表读几行的标题；不给时重复值列表只显示值。 */
  readonly readRowTitles?: (rowIds: readonly string[]) => Promise<ReadonlyMap<string, string | null>>;
}

function optionDraftsChanged(
  original: readonly BaseColumnOptionInput[],
  drafts: readonly EditableColumnOptionDraft[]
): boolean {
  const initialDrafts = createOptionDraftsFromColumn(original);
  return (
    drafts.length !== initialDrafts.length ||
    drafts.some((draft, index) => {
      const orig = initialDrafts[index];
      return (
        !orig ||
        draft.id !== orig.id ||
        draft.name.trim() !== orig.name ||
        draft.category !== orig.category ||
        draft.color !== orig.color
      );
    })
  );
}

/** 对话框里跟着列走的部分：打开时、以及改型提交后换成新类型时，都从列的当前定义重新取一份。 */
function columnDialogState(column: BaseGridColumn, canReadRelationTables: boolean) {
  return {
    column,
    targetKind: columnKindOf(column),
    previewLoading: false,
    preview: null,
    previewStale: false,
    drafts: createOptionDraftsFromColumn(columnOptionsForEditing(column)),
    choiceDisplay: resolveColumnChoiceDisplay(column),
    relationTarget: canReadRelationTables ? pendingRelationTarget(column) : null,
    relationChoice: null,
    ...columnFormatDraftOf(column),
    ratingCap: null,
    agentEditable: column.agentLock === undefined,
    sourceLocked: column.ingestSource?.locked === true,
    unique: column.unique === true,
    uniqueDuplicates: null,
    uniqueDuplicateTitles: null,
  } satisfies Partial<GridActiveColumnDialog>;
}

/**
 * 编辑列对话框：列名、改类型预览与确认、格式、选项与显示方式、列权限。
 * 保存时按“改类型 → 改名 → 格式 → 显示方式 → 选项 → 列权限”的顺序逐项提交，任何一步失败就停在对话框里显示原因，
 * 已成功的步骤照常记撤销。
 */
export function useGridColumnEditDialog(options: GridColumnEditDialogOptions) {
  const getTranslate = (): GridTranslateFn =>
    options.translate?.value ?? defaultGridMessageTranslate;

  const activeDialog = shallowRef<GridActiveColumnDialog | null>(null);
  let previewGeneration = 0;
  let nextOptionDraftSeq = 0;

  function closeDialog(): void {
    previewGeneration += 1;
    activeDialog.value = null;
  }

  function openEditDialog(
    column: BaseGridColumn,
    focusSection: GridColumnEditSection | null = null,
    preset?: { readonly typeSettings: BaseColumnFormat; readonly ratingCap: GridRatingCapCheck }
  ): void {
    previewGeneration += 1;
    activeDialog.value = {
      kind: 'edit',
      ...columnDialogState(column, Boolean(options.listRelationTables)),
      focusSection,
      draftName: column.label,
      allowSimilarPrompt: false,
      ...(preset ?? {}),
      busy: false,
      error: null,
    };
    void loadRelationTarget(column);
  }

  function countRatingsAbove(column: BaseGridColumn, max: number): Promise<number> {
    return options.countTableRows(ratingsAboveQuery(options.containerId.value, column.id, max));
  }

  /**
   * 列头菜单里把评分上限调低：先数超限的格。有超限的就打开编辑列对话框，带上新上限和提示，
   * 由人在对话框里确认（与改类型先预览影响再确认同一种做法）；没有超限返回 false，由菜单直接写入。
   */
  async function confirmLoweredRatingMaxFromMenu(
    column: BaseGridColumn,
    settings: BaseColumnFormat,
    ratingMax: number
  ): Promise<boolean> {
    const overCount = await countRatingsAbove(column, ratingMax);
    if (overCount === 0) return false;
    openEditDialog(column, 'format', { typeSettings: settings, ratingCap: { ratingMax, overCount } });
    return true;
  }

  /** 关联列的目标表读到后补进对话框；对话框已关或换了一列就不管了。 */
  async function loadRelationTarget(column: BaseGridColumn): Promise<void> {
    const list = options.listRelationTables;
    if (activeDialog.value?.relationTarget?.kind !== 'loading' || !list) return;
    // 读到了不动 error：改型后改名失败时对话框正显示着改名的原因。
    let patch: Partial<Pick<GridActiveColumnDialog, 'relationTarget' | 'error'>>;
    try {
      patch = { relationTarget: loadedRelationTarget(await list(column.id)) };
    } catch (error) {
      patch = { relationTarget: null, error: options.mutations.formatError(error) };
    }
    const dialog = activeDialog.value;
    if (dialog?.column.id === column.id) activeDialog.value = { ...dialog, ...patch };
  }

  /** 改成关联时读本项目的表给选择器。读失败照实报错，仍可选不限目标。 */
  async function loadRelationChoices(column: BaseGridColumn): Promise<void> {
    const list = options.listRelationTables;
    let patch: Pick<GridActiveColumnDialog, 'error'> & { readonly tables: readonly BaseGridRelationTargetTable[] };
    try {
      patch = { tables: list ? await list() : [], error: null };
    } catch (error) {
      patch = { tables: [], error: options.mutations.formatError(error) };
    }
    const dialog = activeDialog.value;
    // 读的过程中换了列或改选了别的类型，这次结果作废。
    if (dialog?.column.id !== column.id || !dialog.relationChoice) return;
    activeDialog.value = {
      ...dialog,
      relationChoice: { ...dialog.relationChoice, tables: patch.tables },
      ...(patch.error ? { error: patch.error } : {}),
    };
  }

  function selectRelationTarget(value: string): void {
    const dialog = activeDialog.value;
    if (!dialog?.relationChoice || dialog.busy) return;
    activeDialog.value = { ...dialog, relationChoice: { ...dialog.relationChoice, value }, error: null };
  }

  function updateEditDraft(patch: GridColumnEditDraftPatch): void {
    const dialog = activeDialog.value;
    if (!dialog || dialog.busy) return;
    activeDialog.value = {
      ...dialog,
      ...patch,
      ...(patch.draftName !== undefined ? { allowSimilarPrompt: false } : {}),
      uniqueDuplicates: null,
      uniqueDuplicateTitles: null,
      error: null,
    };
  }

  // ---------- 编辑选项 ----------
  function addOptionDraft(): void {
    const dialog = activeDialog.value;
    if (!dialog || dialog.busy) return;
    nextOptionDraftSeq += 1;
    const colType = isOptionEditableColumnType(dialog.column.type) ? dialog.column.type : 'select';
    activeDialog.value = {
      ...dialog,
      drafts: [
        ...dialog.drafts,
        createNextOptionDraft(
          dialog.drafts,
          colType,
          `new:${nextOptionDraftSeq}`,
          dialog.column.taskRole === 'status'
        ),
      ],
      error: null,
    };
  }

  function removeOptionDraft(key: string): void {
    const dialog = activeDialog.value;
    if (!dialog || dialog.busy) return;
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
      readonly category: GridDraftOptionCategory | '';
      readonly color: GridOptionColor | '';
    }>
  ): void {
    const dialog = activeDialog.value;
    if (!dialog || dialog.busy) return;
    activeDialog.value = {
      ...dialog,
      drafts: dialog.drafts.map(item => (item.key === key ? { ...item, ...patch } : item)),
      error: null,
    };
  }

  function moveOptionDraft(index: number, delta: -1 | 1): void {
    const dialog = activeDialog.value;
    if (!dialog || dialog.busy) return;
    const nextIndex = index + delta;
    if (nextIndex < 0 || nextIndex >= dialog.drafts.length) return;
    const nextDrafts = dialog.drafts.slice();
    const [moved] = nextDrafts.splice(index, 1);
    nextDrafts.splice(nextIndex, 0, moved);
    activeDialog.value = { ...dialog, drafts: nextDrafts, error: null };
  }

  // ---------- 改类型预览 ----------
  async function requestTypePreview(
    column: BaseGridColumn,
    targetKind: GridColumnKind,
    opts?: { readonly preserveStaleNotice?: boolean }
  ): Promise<boolean> {
    const translate = getTranslate();
    const ops = options.source.value.columnOperations;
    const current = activeDialog.value;
    if (!current) return false;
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
      targetKind,
      previewLoading: true,
      preview: null,
      previewStale: opts?.preserveStaleNotice ? current.previewStale : false,
      error: opts?.preserveStaleNotice ? current.error : null,
    };

    const { type, taskRole } = columnKindTarget(targetKind);
    try {
      const receipt = await ops.previewType({
        containerId: options.containerId.value,
        columnId: column.id,
        ...(column.tagId ? { tagId: column.tagId } : {}),
        type,
        ...(taskRole ? { taskRole } : {}),
      });
      if (myGeneration !== previewGeneration) return false;
      const latest = activeDialog.value;
      if (!latest) return false;
      if (!receipt.ok) {
        activeDialog.value = {
          ...latest,
          previewLoading: false,
          preview: null,
          error: formatTaskColumnFailure(translate, receipt) ?? resolveGridText(translate, receipt.message),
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
      if (!latest) return false;
      activeDialog.value = {
        ...latest,
        previewLoading: false,
        preview: null,
        error: options.mutations.formatError(error),
      };
      return false;
    }
  }

  async function selectChangeTypeTarget(targetKind: GridColumnKind): Promise<void> {
    const dialog = activeDialog.value;
    if (!dialog || dialog.busy) return;
    if (targetKind === columnKindOf(dialog.column)) {
      previewGeneration += 1;
      activeDialog.value = {
        ...dialog,
        targetKind,
        previewLoading: false,
        preview: null,
        previewStale: false,
        relationChoice: null,
        error: null,
      };
      return;
    }
    // 目标只在确认时交给后端：值的转换与目标无关，预览不需要它。
    // 依据、产出、前置任务也是关系存储，但目标由任务用途决定，不在这里选。
    const choosingTarget = targetKind === 'relation';
    activeDialog.value = {
      ...dialog,
      relationChoice: choosingTarget ? (dialog.relationChoice ?? { tables: null, value: '' }) : null,
    };
    if (choosingTarget && !dialog.relationChoice) void loadRelationChoices(dialog.column);
    await requestTypePreview(dialog.column, targetKind);
  }

  async function refreshTypePreview(): Promise<boolean> {
    const dialog = activeDialog.value;
    if (!dialog || dialog.busy) return false;
    if (dialog.targetKind === columnKindOf(dialog.column)) return false;
    return requestTypePreview(dialog.column, dialog.targetKind);
  }

  // ---------- 保存 ----------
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
    const typeChanged = dialog.targetKind !== columnKindOf(col);

    if (typeChanged && (!dialog.preview || !previewMatchesKind(dialog.preview, dialog.targetKind))) {
      await requestTypePreview(col, dialog.targetKind);
      return false;
    }
    // 改成关联必须先选目标，保存按钮在没选时已不可用；这里挡住键盘回车等其他入口。
    if (dialog.relationChoice?.value === '') return false;

    // 改类型时格式、显示方式和选项都按新类型重来，这一次只提交类型与名称。
    const nextFormat = typeChanged ? null : editedColumnFormat(col, dialog);

    // 评分上限调低：先数超限的格，有就停下给提示，再点一次保存才写入。
    const loweredMax = nextFormat ? loweredRatingMax(col, nextFormat) : null;
    if (loweredMax !== null && dialog.ratingCap?.ratingMax !== loweredMax) {
      activeDialog.value = { ...dialog, busy: true, error: null };
      let overCount: number;
      try {
        overCount = await countRatingsAbove(col, loweredMax);
      } catch (error) {
        activeDialog.value = { ...dialog, busy: false, error: options.mutations.formatError(error) };
        return false;
      }
      if (overCount > 0) {
        activeDialog.value = { ...dialog, busy: false, ratingCap: { ratingMax: loweredMax, overCount } };
        return false;
      }
      activeDialog.value = dialog;
    }
    const displayChanged =
      !typeChanged &&
      isChoiceDisplayColumnType(col.type) &&
      dialog.choiceDisplay !== resolveColumnChoiceDisplay(col);

    let normalizedOptions: readonly BaseColumnOptionInput[] | null = null;
    if (
      !typeChanged &&
      isOptionEditableColumnType(col.type) &&
      optionDraftsChanged(columnOptionsForEditing(col), dialog.drafts)
    ) {
      const normalized = normalizeEditableColumnOptions(dialog.drafts, translate);
      if (!normalized.ok) {
        activeDialog.value = { ...dialog, error: normalized.message };
        return false;
      }
      normalizedOptions = normalized.options;
    }

    // 列权限与数据来源锁没有撤回批次：开关本身就是撤回方式。AI 生成列不接受这两个设置。
    const accessChanged =
      !typeChanged && !col.generation && dialog.agentEditable !== (col.agentLock === undefined);
    const nextSourceLocked = dialog.sourceLocked ?? col.ingestSource?.locked ?? false;
    const sourceLockChanged =
      !typeChanged &&
      !col.generation &&
      col.ingestSource !== undefined &&
      nextSourceLocked !== col.ingestSource.locked;
    const uniqueChanged =
      !typeChanged &&
      !col.generation &&
      supportsUniqueValues(col.type) &&
      dialog.unique !== (col.unique === true);

    if (
      !typeChanged &&
      !nameChanged &&
      !nextFormat &&
      !displayChanged &&
      !normalizedOptions &&
      !accessChanged &&
      !sourceLockChanged &&
      !uniqueChanged
    ) {
      activeDialog.value = null;
      return true;
    }

    activeDialog.value = {
      ...dialog,
      busy: true,
      previewStale: false,
      uniqueDuplicates: null,
      uniqueDuplicateTitles: null,
      error: null,
    };
    let latestResult: BaseColumnChangeResult | null = null;
    let lastUndoChangeId: string | null = null;
    const recordedUndoSteps: TableUndoStep[] = [];
    let currentColumn = col;
    let currentDrafts = dialog.drafts;
    // 改型提交后，后面的步骤失败时对话框要接着编辑的是新类型的列，不是打开时那一列。
    let retryDialog = dialog;

    const flushCommittedSteps = (): void => {
      if (!latestResult || recordedUndoSteps.length === 0) return;
      const steps = recordedUndoSteps.splice(0);
      options.mutations.finishCommittedColumnMutation(
        { ...latestResult, changeId: lastUndoChangeId },
        trimmedName,
        steps
      );
    };

    const failWith = (message: string, extra?: Partial<GridActiveColumnDialog>): false => {
      // 失败前已经提交的步骤立即进入撤销历史并刷新行窗口；重试时本地基线已经包含它们。
      flushCommittedSteps();
      activeDialog.value = {
        ...retryDialog,
        drafts: currentDrafts,
        column: currentColumn,
        busy: false,
        error: message,
        ...extra,
      };
      if (retryDialog !== dialog) void loadRelationTarget(currentColumn);
      return false;
    };

    // 1. 若修改类型，优先执行 confirm 以使用预览对应的 expectedLayoutRevision。
    if (typeChanged && dialog.preview) {
      // 不带任务用途表示改回普通列；任务列的目标表由后端按用途定，不带关系目标。
      const { type, taskRole } = columnKindTarget(dialog.targetKind);
      const retype = {
        type,
        ...(taskRole ? { taskRole } : {}),
        ...(dialog.relationChoice ? relationTargetRequest(dialog.relationChoice.value) : {}),
      };
      const receipt = await options.mutations.applyColumnMutation({
        kind: 'confirm',
        containerId: options.containerId.value,
        columnId: currentColumn.id,
        ...(currentColumn.tagId ? { tagId: currentColumn.tagId } : {}),
        ...retype,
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
          await requestTypePreview(currentColumn, dialog.targetKind, {
            preserveStaleNotice: true,
          });
          return false;
        }
        activeDialog.value = {
          ...dialog,
          busy: false,
          error: formatTaskColumnFailure(translate, receipt) ?? resolveGridText(translate, receipt.message),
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
          retype,
        });
      }
      // 改型会换掉格式、选项和显示方式。只改类型、留着旧设置的话，再次保存会把旧格式当成
      // 用户的改动写进新类型，多记一步撤销；选项也会按改型前的清单整份覆盖。
      const retyped = receipt.result.column;
      if (!retyped) throw new Error('改型回执缺少改型后的列。');
      const retypedColumn = gridColumnOf(retyped, currentColumn.storedWidth);
      currentColumn = currentColumn.ingestSource
        ? { ...retypedColumn, ingestSource: currentColumn.ingestSource }
        : retypedColumn;
      retryDialog = {
        ...dialog,
        ...columnDialogState(currentColumn, Boolean(options.listRelationTables)),
      };
      currentDrafts = retryDialog.drafts;
    }

    // 2. 重命名
    if (nameChanged) {
      const receipt = await options.mutations.applyColumnMutation({
        kind: 'rename',
        containerId: options.containerId.value,
        columnId: currentColumn.id,
        ...(currentColumn.tagId ? { tagId: currentColumn.tagId } : {}),
        name: trimmedName,
        ...(allowSimilar ? { allowSimilar: true } : {}),
        expectedLayoutRevision: options.getLayoutTarget().expectedLayoutRevision,
      });
      if (!receipt.ok) {
        return failWith(resolveGridText(translate, receipt.message), {
          allowSimilarPrompt: receipt.code === 'similar_name',
        });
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

    // 3. 格式（与列头菜单里的格式切换走同一条写入与撤回路径）
    if (nextFormat) {
      const committed = await options.formatCommit.commitColumnFormat(
        currentColumn,
        nextFormat,
        trimmedName
      );
      if (!committed.ok) return failWith(committed.message);
      latestResult = committed.result;
      if (committed.undoStep) recordedUndoSteps.push(committed.undoStep);
      currentColumn = { ...currentColumn, settings: nextFormat };
    }

    // 4. 选项显示方式
    if (displayChanged) {
      const committed = await options.formatCommit.commitColumnDisplay(
        currentColumn,
        dialog.choiceDisplay,
        trimmedName
      );
      if (!committed.ok) return failWith(committed.message);
      latestResult = committed.result;
      if (committed.undoStep) recordedUndoSteps.push(committed.undoStep);
      currentColumn = { ...currentColumn, choiceDisplay: dialog.choiceDisplay };
    }

    // 5. 选项列表
    if (normalizedOptions) {
      const receipt = await options.mutations.applyColumnMutation({
        kind: 'options',
        containerId: options.containerId.value,
        columnId: currentColumn.id,
        ...(currentColumn.tagId ? { tagId: currentColumn.tagId } : {}),
        options: normalizedOptions,
        expectedLayoutRevision: options.getLayoutTarget().expectedLayoutRevision,
      });
      if (!receipt.ok) return failWith(resolveGridText(translate, receipt.message));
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
      const savedOptions = receipt.result.options;
      const nextOptions = savedOptions ?? normalizedOptions;
      currentColumn = {
        ...currentColumn,
        ...(nextOptions ? { options: nextOptions } : {}),
        ...(receipt.result.unclaimableOptionIds !== undefined
          ? { unclaimableOptionIds: receipt.result.unclaimableOptionIds }
          : {}),
      };
      if (savedOptions && savedOptions.length === currentDrafts.length) {
        currentDrafts = currentDrafts.map((draft, index) => {
          const savedId = savedOptions[index]?.id;
          return !draft.id && savedId ? { ...draft, id: savedId } : draft;
        });
      }
    }

    // 6. 列权限
    if (accessChanged) {
      const receipt = await options.mutations.applyColumnMutation({
        kind: 'agentAccess',
        containerId: options.containerId.value,
        columnId: currentColumn.id,
        ...(currentColumn.tagId ? { tagId: currentColumn.tagId } : {}),
        agentEditable: dialog.agentEditable,
        expectedLayoutRevision: options.getLayoutTarget().expectedLayoutRevision,
      });
      if (!receipt.ok) return failWith(resolveGridText(translate, receipt.message));
      options.updateLayoutRevision(receipt.result.revision);
      latestResult = receipt.result;
      const nextColumn: { -readonly [Key in keyof BaseGridColumn]: BaseGridColumn[Key] } = {
        ...currentColumn,
      };
      if (dialog.agentEditable) delete nextColumn.agentLock;
      else nextColumn.agentLock = 'setting';
      currentColumn = nextColumn;
    }

    // 6b. 数据来源修改锁定（独立于允许 Agent 编辑，走既有 columnOperations.ingestLock 合同）
    if (sourceLockChanged) {
      const receipt = await options.mutations.applyColumnMutation({
        kind: 'ingestLock',
        containerId: options.containerId.value,
        columnId: currentColumn.id,
        ...(currentColumn.tagId ? { tagId: currentColumn.tagId } : {}),
        locked: nextSourceLocked,
        expectedLayoutRevision: options.getLayoutTarget().expectedLayoutRevision,
      });
      if (!receipt.ok) return failWith(resolveGridText(translate, receipt.message));
      options.updateLayoutRevision(receipt.result.revision);
      latestResult = receipt.result;
      if (currentColumn.ingestSource) {
        currentColumn = {
          ...currentColumn,
          ingestSource: {
            ...currentColumn.ingestSource,
            locked: nextSourceLocked,
            active: nextSourceLocked
              ? currentColumn.ingestSource.locked
                ? currentColumn.ingestSource.active
                : false
              : false,
          },
        };
      }
    }

    // 7. 不允许重复。已有重复时开启失败，留在对话框里列出重复的值，由人处理后再开。
    if (uniqueChanged) {
      const receipt = await options.mutations.applyColumnMutation({
        kind: 'unique',
        containerId: options.containerId.value,
        columnId: currentColumn.id,
        ...(currentColumn.tagId ? { tagId: currentColumn.tagId } : {}),
        unique: dialog.unique,
        expectedLayoutRevision: options.getLayoutTarget().expectedLayoutRevision,
      });
      if (!receipt.ok) {
        if (receipt.code === 'duplicate_values' && receipt.duplicates) {
          const duplicates = receipt.duplicates;
          failWith(
            formatGridMessage(translate, 'base.grid.column.unique.duplicatesFound', {
              count: duplicates.count,
            }),
            { uniqueDuplicates: duplicates, uniqueDuplicateTitles: null }
          );
          void showDuplicateTitles(duplicates);
          return false;
        }
        return failWith(resolveGridText(translate, receipt.message));
      }
      options.updateLayoutRevision(receipt.result.revision);
      latestResult = receipt.result;
    }

    if (latestResult) {
      options.mutations.finishCommittedColumnMutation(
        { ...latestResult, changeId: lastUndoChangeId },
        trimmedName,
        recordedUndoSteps
      );
    }
    activeDialog.value = null;
    return true;
  }

  /**
   * 补上重复值两侧记录的标题。读完时对话框若已关闭、改了草稿或换了一批重复值，就丢弃结果。
   */
  async function showDuplicateTitles(duplicates: GridUniqueDuplicates): Promise<void> {
    if (!options.readRowTitles) return;
    const rowIds = duplicates.samples.flatMap(sample => [sample.rowId, sample.conflictId]);
    const titles = await options.readRowTitles(rowIds);
    const dialog = activeDialog.value;
    if (dialog?.uniqueDuplicates !== duplicates) return;
    activeDialog.value = { ...dialog, uniqueDuplicateTitles: titles };
  }

  /**
   * 从重复值列表定位到那一行：定位成功才关闭对话框并选中这一列的格；
   * 记录不在当前视图里时保留对话框，就地说明原因。
   */
  async function locateDuplicateRow(rowId: string): Promise<void> {
    const dialog = activeDialog.value;
    if (!dialog || dialog.busy || !options.focusCell) return;
    let located: unknown;
    try {
      located = await options.focusCell(rowId, dialog.column.id);
    } catch (error) {
      const latest = activeDialog.value;
      if (!latest || latest.kind !== 'edit' || latest.column.id !== dialog.column.id) return;
      activeDialog.value = { ...latest, error: options.mutations.formatError(error) };
      return;
    }
    const latest = activeDialog.value;
    if (!latest || latest.kind !== 'edit' || latest.column.id !== dialog.column.id) return;
    if (located === 'focused') {
      closeDialog();
      return;
    }
    if (located === 'unavailable') {
      activeDialog.value = {
        ...latest,
        error: formatGridMessage(getTranslate(), 'base.grid.column.unique.locateOutOfView'),
      };
    }
  }

  return {
    activeDialog,
    openEditDialog,
    locateDuplicateRow,
    confirmLoweredRatingMaxFromMenu,
    closeDialog,
    updateEditDraft,
    submitEdit,
    addOptionDraft,
    removeOptionDraft,
    updateOptionDraft,
    moveOptionDraft,
    selectChangeTypeTarget,
    selectRelationTarget,
    refreshTypePreview,
  };
}


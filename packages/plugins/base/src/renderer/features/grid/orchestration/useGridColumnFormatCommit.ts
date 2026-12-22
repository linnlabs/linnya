import type {
  BaseChoiceDisplay,
  BaseColumnChangeResult,
  BaseColumnFormat,
  BaseViewLayoutTarget,
} from '@plugin/base/shared';
import type { Ref } from 'vue';
import {
  defaultGridMessageTranslate,
  resolveGridText,
  type GridTranslateFn,
} from '../definitions/gridMessages';
import type { BaseGridColumn } from '../definitions/gridTypes';
import { columnFormatOf } from '../functions/columnFormat';
import { resolveColumnChoiceDisplay } from '../functions/gridColumnMenu';
import type { TableUndoStep } from '../functions/tableUndoStack';
import type { GridColumnMutations } from './useGridColumnMutations';

export interface GridColumnFormatCommitOptions {
  readonly containerId: Ref<string>;
  readonly mutations: Pick<GridColumnMutations, 'applyColumnMutation'>;
  readonly getLayoutTarget: () => BaseViewLayoutTarget;
  readonly updateLayoutRevision: (revision: number, viewId?: string) => void;
  readonly translate?: Ref<GridTranslateFn>;
}

export type GridColumnSettingCommitResult =
  | {
      readonly ok: true;
      readonly result: BaseColumnChangeResult;
      /** 后端判定与现有设置相同、没有写入时为 null，不能多记一步什么也没改的撤销。 */
      readonly undoStep: TableUndoStep | null;
    }
  | { readonly ok: false; readonly message: string };

/**
 * 列的显示设置（格式、单选显示方式）真正写入一次就记一步撤销：
 * 撤回前的值取自写入前这一列的设置，只含本类型认的键（见 columnFormatOf），
 * 这样以后给日期等类型加格式时，撤回发回去的设置也不会被后端拒绝。
 */
export function useGridColumnFormatCommit(options: GridColumnFormatCommitOptions) {
  const getTranslate = (): GridTranslateFn =>
    options.translate?.value ?? defaultGridMessageTranslate;

  function targetOf(column: BaseGridColumn) {
    return {
      containerId: options.containerId.value,
      columnId: column.id,
      ...(column.tagId ? { tagId: column.tagId } : {}),
      expectedLayoutRevision: options.getLayoutTarget().expectedLayoutRevision,
    };
  }

  /** 写入才推进布局版本；版本没动就是后端判定没有变化。 */
  function written(
    target: { readonly expectedLayoutRevision: number },
    result: BaseColumnChangeResult
  ): boolean {
    return result.revision !== target.expectedLayoutRevision;
  }

  async function commitColumnFormat(
    column: BaseGridColumn,
    settings: BaseColumnFormat,
    columnLabel: string
  ): Promise<GridColumnSettingCommitResult> {
    const beforeFormat = columnFormatOf(column.type, column.settings);
    const afterFormat = columnFormatOf(column.type, settings);
    const target = targetOf(column);
    const receipt = await options.mutations.applyColumnMutation({
      kind: 'format',
      ...target,
      settings: afterFormat,
    });
    if (!receipt.ok) return { ok: false, message: resolveGridText(getTranslate(), receipt.message) };
    options.updateLayoutRevision(receipt.result.revision);
    return {
      ok: true,
      result: receipt.result,
      undoStep: written(target, receipt.result)
        ? {
            kind: 'columnFormat',
            columnId: column.id,
            columnLabel,
            ...(column.tagId ? { tagId: column.tagId } : {}),
            beforeFormat,
            afterFormat,
          }
        : null,
    };
  }

  async function commitColumnDisplay(
    column: BaseGridColumn,
    choiceDisplay: BaseChoiceDisplay,
    columnLabel: string
  ): Promise<GridColumnSettingCommitResult> {
    const beforeDisplay = resolveColumnChoiceDisplay(column);
    const target = targetOf(column);
    const receipt = await options.mutations.applyColumnMutation({
      kind: 'display',
      ...target,
      choiceDisplay,
    });
    if (!receipt.ok) return { ok: false, message: resolveGridText(getTranslate(), receipt.message) };
    options.updateLayoutRevision(receipt.result.revision);
    return {
      ok: true,
      result: receipt.result,
      undoStep: written(target, receipt.result)
        ? {
            kind: 'columnDisplay',
            columnId: column.id,
            columnLabel,
            ...(column.tagId ? { tagId: column.tagId } : {}),
            beforeDisplay,
            afterDisplay: choiceDisplay,
          }
        : null,
    };
  }

  return { commitColumnFormat, commitColumnDisplay };
}

export type GridColumnFormatCommit = ReturnType<typeof useGridColumnFormatCommit>;

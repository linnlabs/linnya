import type { JsonValue } from '@app/schemas';
import type { BaseChoiceDisplay, BaseColumnFormat } from '@plugin/base/shared';
import type { GridMessageKey } from '../definitions/gridMessages';

export const TABLE_UNDO_MAX_STEPS = 100;

export interface TableUndoCellEntry {
  readonly rowId: string;
  readonly columnId: string;
  readonly beforeValue: JsonValue;
  readonly afterValue: JsonValue;
  /** 写入前的行版本，用于识别外部并发修改是否插队。 */
  readonly baseVersion: number;
  /** 写入后的当前跟踪行版本（撤销/重做时作为 expectedVersion）。 */
  version: number;
  /** 若期间有外部写操作打断该行版本链，则撤销/重做跳过该格。 */
  externalConflict?: boolean;
}

export interface TableUndoRowVersion {
  readonly rowId: string;
  readonly baseVersion: number;
  version: number;
  externalConflict?: boolean;
}

export type TableUndoStep =
  | {
      readonly kind: 'cellWrites';
      readonly cells: readonly TableUndoCellEntry[];
      /** 撤销该步成功后向用户展示的非错误提示（如新建关联行撤销仅解除关联）。 */
      readonly undoNoticeKey?: GridMessageKey;
    }
  | {
      readonly kind: 'pasteAppend';
      readonly existingCells: readonly TableUndoCellEntry[];
      readonly createdRows: readonly TableUndoRowVersion[];
    }
  | {
      readonly kind: 'addRows';
      readonly rows: readonly TableUndoRowVersion[];
    }
  | {
      readonly kind: 'deleteRows';
      readonly rows: readonly TableUndoRowVersion[];
    }
  | {
      readonly kind: 'moveRows';
      readonly rows: readonly TableUndoRowVersion[];
      readonly previousAfterRowId: string | null;
      readonly nextAfterRowId: string | null;
    }
  | {
      readonly kind: 'moveBoardCard';
      readonly rowId: string;
      readonly columnId: string;
      readonly beforeValue: JsonValue;
      readonly afterValue: JsonValue;
      readonly previousAfterRowId: string | null;
      readonly nextAfterRowId: string | null;
      readonly baseVersion: number;
      version: number;
      externalConflict?: boolean;
    }
  | {
      readonly kind: 'columnChange';
      readonly columnId: string;
      readonly columnLabel: string;
      readonly tagId?: string;
      readonly changeId: string;
      readonly operation: 'rename' | 'options' | 'changeType' | 'duplicate' | 'remove';
    }
  | {
      readonly kind: 'columnFormat';
      readonly columnId: string;
      readonly columnLabel: string;
      readonly tagId?: string;
      readonly beforeFormat: BaseColumnFormat;
      readonly afterFormat: BaseColumnFormat;
    }
  | {
      readonly kind: 'columnDisplay';
      readonly columnId: string;
      readonly columnLabel: string;
      readonly tagId?: string;
      readonly beforeDisplay: BaseChoiceDisplay;
      readonly afterDisplay: BaseChoiceDisplay;
    }
  | {
      readonly kind: 'columnCreate';
      readonly columnId: string;
      readonly columnLabel: string;
      readonly tagId?: string;
      /** 撤销新建列（执行 remove）后后端返回的 changeId，用于重做恢复。 */
      redoChangeId?: string | null;
    };

export interface TableUndoStackState {
  readonly undoStack: TableUndoStep[];
  readonly redoStack: TableUndoStep[];
  readonly knownRowVersions: Map<string, number>;
}

export function cloneUndoJsonValue(value: JsonValue | undefined): JsonValue {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'object') return value;
  try {
    return JSON.parse(JSON.stringify(value)) as JsonValue;
  } catch {
    return value;
  }
}

export function createTableUndoStackState(): TableUndoStackState {
  return {
    undoStack: [],
    redoStack: [],
    knownRowVersions: new Map<string, number>(),
  };
}

interface StepRowTransition {
  readonly rowId: string;
  readonly baseVersion: number;
  readonly afterVersion: number;
}

function collectStepRowTransitions(step: TableUndoStep): readonly StepRowTransition[] {
  const byRow = new Map<string, StepRowTransition>();
  const register = (rowId: string, baseVersion: number, afterVersion: number) => {
    const existing = byRow.get(rowId);
    if (!existing) {
      byRow.set(rowId, { rowId, baseVersion, afterVersion });
      return;
    }
    byRow.set(rowId, {
      rowId,
      baseVersion: existing.baseVersion,
      afterVersion: Math.max(existing.afterVersion, afterVersion),
    });
  };

  if (step.kind === 'cellWrites') {
    for (const c of step.cells) register(c.rowId, c.baseVersion, c.version);
  } else if (step.kind === 'pasteAppend') {
    for (const c of step.existingCells) register(c.rowId, c.baseVersion, c.version);
    for (const r of step.createdRows) register(r.rowId, r.baseVersion, r.version);
  } else if (step.kind === 'addRows' || step.kind === 'deleteRows' || step.kind === 'moveRows') {
    for (const r of step.rows) register(r.rowId, r.baseVersion, r.version);
  } else if (step.kind === 'moveBoardCard') {
    register(step.rowId, step.baseVersion, step.version);
  }
  return Array.from(byRow.values());
}

function visitStepRowEntries(
  step: TableUndoStep,
  visitor: (entry: { readonly rowId: string; version: number; externalConflict?: boolean }) => void
): void {
  if (step.kind === 'cellWrites') {
    for (const c of step.cells) visitor(c);
  } else if (step.kind === 'pasteAppend') {
    for (const c of step.existingCells) visitor(c);
    for (const r of step.createdRows) visitor(r);
  } else if (step.kind === 'addRows' || step.kind === 'deleteRows' || step.kind === 'moveRows') {
    for (const r of step.rows) visitor(r);
  } else if (step.kind === 'moveBoardCard') {
    visitor(step);
  }
}

function markRowConflictedInStack(stack: readonly TableUndoStep[], rowId: string): void {
  for (const step of stack) {
    visitStepRowEntries(step, entry => {
      if (entry.rowId === rowId) {
        entry.externalConflict = true;
      }
    });
  }
}

/**
 * 在本地撤销/重做或连贯写入推进某行版本后，同步更新栈内尚未被外部修改打断的历史版本，
 * 确保连续撤销/重做同一行时不会误报冲突，而一旦有外部改写插队则保留原版本以触发跳过保护。
 */
export function syncRowVersionAcrossStacks(
  state: TableUndoStackState,
  rowId: string,
  fromVersion: number,
  toVersion: number,
  extraStep?: TableUndoStep
): void {
  state.knownRowVersions.set(rowId, toVersion);
  const updateStep = (step: TableUndoStep) => {
    visitStepRowEntries(step, entry => {
      if (entry.rowId === rowId && !entry.externalConflict && entry.version === fromVersion) {
        entry.version = toVersion;
      }
    });
  };
  for (const step of state.undoStack) updateStep(step);
  for (const step of state.redoStack) updateStep(step);
  if (extraStep) updateStep(extraStep);
}

/**
 * 记录一步新的用户表内操作：
 * - 若发现某行在两步本地编辑之间被外部改动过（knownRowVersions !== baseVersion），将旧步骤标记为外部冲突；
 * - 若版本链连续，则推进旧步骤上该行的跟踪版本；
 * - 清空重做栈，并按容量上限裁剪最旧步骤。
 */
export function pushTableUndoStep(
  state: TableUndoStackState,
  step: TableUndoStep,
  maxSteps: number = TABLE_UNDO_MAX_STEPS
): void {
  const transitions = collectStepRowTransitions(step);
  for (const tr of transitions) {
    const prevKnown = state.knownRowVersions.get(tr.rowId);
    if (prevKnown !== undefined) {
      if (prevKnown === tr.baseVersion) {
        syncRowVersionAcrossStacks(state, tr.rowId, prevKnown, tr.afterVersion);
      } else {
        markRowConflictedInStack(state.undoStack, tr.rowId);
        state.knownRowVersions.set(tr.rowId, tr.afterVersion);
      }
    } else {
      state.knownRowVersions.set(tr.rowId, tr.afterVersion);
    }
  }

  state.undoStack.push(step);
  if (state.undoStack.length > maxSteps) {
    state.undoStack.splice(0, state.undoStack.length - maxSteps);
  }
  state.redoStack.length = 0;
}

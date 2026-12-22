import type { JsonValue } from '@app/schemas';
import type {
  BaseChoiceDisplay,
  BaseColumnFormat,
  BaseColumnTypeTarget,
  BaseRelationTargetChoice,
} from '@plugin/base/shared';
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

/** 改型时选的目标类型、任务用途和关联目标；重做时按同一目标重新预览并确认。 */
export type TableUndoRetypeTarget = Pick<BaseColumnTypeTarget, 'type' | 'taskRole'> &
  BaseRelationTargetChoice;

export type TableUndoColumnChange = {
  readonly kind: 'columnChange';
  readonly columnId: string;
  readonly columnLabel: string;
  readonly tagId?: string;
  /** 后端的撤回凭据只能用一次，重做改型后换成新的那份。 */
  changeId: string;
} & (
  | { readonly operation: 'rename' | 'options' | 'duplicate' | 'remove' }
  | { readonly operation: 'changeType'; readonly retype: TableUndoRetypeTarget }
);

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
  | TableUndoColumnChange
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
      /**
       * 一次提交建出的全部列，按界面上的顺序。用户点一次“创建”只算一步：
       * 撤销从最后一列起逐列移除，重做从第一列起逐列恢复。
       */
      readonly columns: readonly TableUndoCreatedColumn[];
      readonly tagId?: string;
    };

export interface TableUndoCreatedColumn {
  readonly columnId: string;
  readonly columnLabel: string;
  /**
   * 这一列被撤销移除后后端返回的 changeId，重做时用它恢复。
   * 有值就表示这一列当前已被移除：撤销或重做中途失败时，再按一次只处理还没处理的列。
   */
  redoChangeId?: string | null;
}

// 通常一行只出现在一步。直接复用步骤里的条目，只有同一行被多步引用时才创建集合。
type RowHistory = TableUndoRowVersion | { version: number; entries: Set<TableUndoRowVersion> };

export interface TableUndoStackState {
  readonly undoStack: TableUndoStep[];
  readonly redoStack: TableUndoStep[];
  readonly rows: Map<string, RowHistory>;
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
    rows: new Map(),
  };
}

function* stepRowEntries(step: TableUndoStep): Iterable<TableUndoRowVersion> {
  switch (step.kind) {
    case 'cellWrites':
      yield* step.cells;
      break;
    case 'pasteAppend':
      yield* step.existingCells;
      yield* step.createdRows;
      break;
    case 'addRows':
    case 'deleteRows':
    case 'moveRows':
      yield* step.rows;
      break;
    case 'moveBoardCard':
      yield step;
      break;
  }
}

/** 栈间移动不改变索引，只有真正丢弃步骤才移除它持有的行。 */
export function releaseTableUndoStep(state: TableUndoStackState, step: TableUndoStep): void {
  for (const entry of stepRowEntries(step)) {
    const history = state.rows.get(entry.rowId);
    if (!history) continue;
    if ('entries' in history) {
      history.entries.delete(entry);
      if (history.entries.size > 1) continue;
      const [remaining] = history.entries;
      if (remaining) {
        if (remaining.version === history.version) state.rows.set(entry.rowId, remaining);
        continue;
      }
    }
    state.rows.delete(entry.rowId);
  }
}

export function syncRowVersionAcrossStacks(
  state: TableUndoStackState,
  rowId: string,
  fromVersion: number,
  toVersion: number
): void {
  // 回执版本正好比跟踪版本大一，说明中间没有别的写入，同行为同一版本的条目照旧一起推进。
  // 大于一说明期间系统补过值或别人改过这一行；这时不推进这一行其他条目，
  // 否则“新增一行 → 别人往这行填内容 → 撤销自己的改格 → 再撤销新增”会用新版本把别人填的内容一起删掉。
  if (toVersion > fromVersion + 1) return;
  const history = state.rows.get(rowId);
  if (!history) return;
  if ('entries' in history) {
    for (const entry of history.entries) {
      if (!entry.externalConflict && entry.version === fromVersion) entry.version = toVersion;
    }
    history.version = toVersion;
  } else if (!history.externalConflict && history.version === fromVersion) {
    history.version = toVersion;
  } else {
    state.rows.set(rowId, { version: toVersion, entries: new Set([history]) });
  }
}

export function pushTableUndoStep(
  state: TableUndoStackState,
  step: TableUndoStep,
  maxSteps = TABLE_UNDO_MAX_STEPS
): void {
  for (const discarded of state.redoStack.splice(0)) releaseTableUndoStep(state, discarded);

  // 同批同一行可含多个格，只以该行第一次写入前、最后一次写入后的版本推进旧历史。
  const changes = new Map<
    string,
    { before: number; after: number; entries: TableUndoRowVersion[] }
  >();
  for (const entry of stepRowEntries(step)) {
    const change = changes.get(entry.rowId);
    if (change) {
      change.after = Math.max(change.after, entry.version);
      change.entries.push(entry);
    } else
      changes.set(entry.rowId, {
        before: entry.baseVersion,
        after: entry.version,
        entries: [entry],
      });
  }
  for (const [rowId, change] of changes) {
    const history = state.rows.get(rowId);
    const [first] = change.entries;
    if (!history) {
      state.rows.set(
        rowId,
        change.entries.length === 1
          ? first
          : { version: change.after, entries: new Set(change.entries) }
      );
      continue;
    }
    const previous = 'entries' in history ? history.entries : new Set([history]);
    for (const entry of previous) {
      if (history.version !== change.before) entry.externalConflict = true;
      else if (!entry.externalConflict && entry.version === change.before)
        entry.version = change.after;
    }
    for (const entry of change.entries) previous.add(entry);
    state.rows.set(rowId, { version: change.after, entries: previous });
  }
  state.undoStack.push(step);
  for (const discarded of state.undoStack.splice(
    0,
    Math.max(0, state.undoStack.length - maxSteps)
  )) {
    releaseTableUndoStep(state, discarded);
  }
}

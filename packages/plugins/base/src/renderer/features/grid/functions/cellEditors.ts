import type { JsonValue } from '@app/schemas';
import type { BaseCellWriteReceipt, BaseColumnTypeId } from '@plugin/base/shared';
import type {
  GridCellEditorRegistration,
  GridCellEditorRegistry,
} from '../definitions/cellEditorRegistry';
import type { BaseGridRowHeight } from '../definitions/gridTypes';

const STRICT_NUMBER_PATTERN = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/;
const IME_PROCESS_KEY_CODE = 229;

export type GridEditCommitReason = 'enter' | 'tab' | 'shiftTab' | 'blur';

export interface GridEditConflict {
  readonly latestValue: JsonValue;
  readonly latestDisplay: string;
  readonly latestVersion: number;
  readonly rowMissing: boolean;
}

export interface GridEditSession {
  readonly rowId: string;
  readonly columnId: string;
  readonly columnType: BaseColumnTypeId;
  readonly rowIndex: number;
  readonly initialValue: JsonValue;
  readonly expectedVersion: number;
  readonly draft: string;
  readonly errorMessage: string | null;
  readonly conflict: GridEditConflict | null;
  readonly submitting: boolean;
  readonly replaceOnEntry: boolean;
}

export interface BeginCellEditInput {
  readonly rowId: string;
  readonly columnId: string;
  readonly columnType: BaseColumnTypeId;
  readonly rowIndex: number;
  readonly currentValue: JsonValue | undefined;
  readonly expectedVersion: number;
  readonly readonly?: boolean;
  readonly initialText?: string;
  readonly registry: GridCellEditorRegistry;
}

export type PreparedEditCommit =
  | { readonly kind: 'invalid'; readonly session: GridEditSession }
  | { readonly kind: 'unchanged' }
  | { readonly kind: 'write'; readonly value: JsonValue; readonly session: GridEditSession };

export type EditWriteOutcome =
  | { readonly done: true; readonly version: number }
  | { readonly done: false; readonly session: GridEditSession };

function stringifyFallback(value: JsonValue | undefined): string {
  if (value === undefined || value === null) return '';
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }
  return JSON.stringify(value);
}

export const textCellEditorRegistration: GridCellEditorRegistration = {
  typeId: 'text',
  align: 'left',
  numeric: false,
  inputMode: 'text',
  editable: true,
  supportsMultiline: true,
  formatDisplay(value) {
    return stringifyFallback(value);
  },
  toDraft(value) {
    return stringifyFallback(value);
  },
  parseDraft(draft) {
    return { ok: true, value: draft };
  },
};

export const numberCellEditorRegistration: GridCellEditorRegistration = {
  typeId: 'number',
  align: 'right',
  numeric: true,
  inputMode: 'decimal',
  editable: true,
  supportsMultiline: false,
  formatDisplay(value) {
    if (value === undefined || value === null) return '';
    return typeof value === 'number' ? String(value) : stringifyFallback(value);
  },
  toDraft(value) {
    if (value === undefined || value === null) return '';
    return typeof value === 'number' ? String(value) : stringifyFallback(value);
  },
  parseDraft(draft) {
    const trimmed = draft.trim();
    if (trimmed === '') {
      return { ok: true, value: null };
    }
    if (!STRICT_NUMBER_PATTERN.test(trimmed)) {
      return { ok: false, message: 'base.grid.invalidNumber' };
    }
    const parsed = Number(trimmed);
    if (!Number.isFinite(parsed)) {
      return { ok: false, message: 'base.grid.numberRange' };
    }
    return { ok: true, value: parsed };
  },
};

export const DEFAULT_GRID_CELL_EDITOR_REGISTRY: GridCellEditorRegistry = {
  text: textCellEditorRegistration,
  number: numberCellEditorRegistration,
};

/**
 * 按列类型查登记表；尚未登记的类型按只读展示降级，避免在网格中散落类型分支。
 */
export function resolveCellEditorRegistration(
  registry: GridCellEditorRegistry,
  typeId: BaseColumnTypeId
): GridCellEditorRegistration {
  const registered = registry[typeId];
  if (registered) return registered;
  return {
    typeId,
    align: 'left',
    numeric: false,
    inputMode: 'text',
    editable: false,
    formatDisplay: stringifyFallback,
    toDraft: stringifyFallback,
    parseDraft: () => ({ ok: false, message: 'base.grid.readonlyType' }),
  };
}

export function beginCellEdit(input: BeginCellEditInput): GridEditSession | null {
  if (input.readonly) return null;
  const registration = resolveCellEditorRegistration(input.registry, input.columnType);
  if (!registration.editable) return null;

  const initialValue: JsonValue = input.currentValue ?? null;
  const replaceOnEntry = input.initialText !== undefined;
  const draft = replaceOnEntry ? input.initialText : registration.toDraft(input.currentValue);

  return {
    rowId: input.rowId,
    columnId: input.columnId,
    columnType: input.columnType,
    rowIndex: input.rowIndex,
    initialValue,
    expectedVersion: input.expectedVersion,
    draft,
    errorMessage: null,
    conflict: null,
    submitting: false,
    replaceOnEntry,
  };
}

export function updateEditDraft(session: GridEditSession, nextDraft: string): GridEditSession {
  if (session.draft === nextDraft && session.errorMessage === null) return session;
  return {
    ...session,
    draft: nextDraft,
    errorMessage: null,
  };
}

export function prepareEditCommit(
  session: GridEditSession,
  registry: GridCellEditorRegistry
): PreparedEditCommit {
  const registration = resolveCellEditorRegistration(registry, session.columnType);
  const parsed = registration.parseDraft(session.draft);
  if (!parsed.ok) {
    return {
      kind: 'invalid',
      session: {
        ...session,
        submitting: false,
        errorMessage: parsed.message,
      },
    };
  }

  if (parsed.value === session.initialValue) {
    return { kind: 'unchanged' };
  }

  return {
    kind: 'write',
    value: parsed.value,
    session: {
      ...session,
      submitting: true,
      errorMessage: null,
    },
  };
}

export function applyEditWriteReceipt(
  session: GridEditSession,
  receipt: BaseCellWriteReceipt
): EditWriteOutcome {
  if (receipt.ok) {
    return { done: true, version: receipt.result.version };
  }
  return {
    done: false,
    session: {
      ...session,
      submitting: false,
      errorMessage: receipt.message,
    },
  };
}

/**
 * 提交遇到 version_conflict 并重读到远端最新值后，把冲突详情挂到当前编辑会话，
 * 保留用户草稿以便在“用我的”与“用最新的”之间明确抉择。
 */
export function attachEditConflict(
  session: GridEditSession,
  latest: {
    readonly latestValue: JsonValue;
    readonly latestVersion: number;
    readonly rowMissing?: boolean;
  },
  registry: GridCellEditorRegistry
): GridEditSession {
  const registration = resolveCellEditorRegistration(registry, session.columnType);
  return {
    ...session,
    submitting: false,
    errorMessage: null,
    conflict: {
      latestValue: latest.latestValue,
      latestDisplay: registration.formatDisplay(latest.latestValue),
      latestVersion: latest.latestVersion,
      rowMissing: Boolean(latest.rowMissing),
    },
  };
}

/**
 * 用户选择“用我的”：把基准版本推进到远端最新版本，以继续提交当前草稿。
 */
export function prepareConflictUseMine(session: GridEditSession): GridEditSession | null {
  if (!session.conflict || session.conflict.rowMissing) return null;
  return {
    ...session,
    initialValue: session.conflict.latestValue,
    expectedVersion: session.conflict.latestVersion,
    conflict: null,
    errorMessage: null,
    submitting: false,
  };
}

/**
 * 用户选择“用最新的”：产出需要同步回本地窗口缓存的远端最新值与版本。
 */
export function extractConflictLatestSync(session: GridEditSession): {
  readonly rowId: string;
  readonly columnId: string;
  readonly value: JsonValue;
  readonly version: number;
  readonly rowMissing: boolean;
} | null {
  if (!session.conflict) return null;
  return {
    rowId: session.rowId,
    columnId: session.columnId,
    value: session.conflict.latestValue,
    version: session.conflict.latestVersion,
    rowMissing: session.conflict.rowMissing,
  };
}

/**
 * 输入法组合期间屏蔽提交、取消与表格切格按键，防止选词回车误提交草稿。
 */
export function shouldBlockEditKeyForIme(
  event: { readonly isComposing: boolean; readonly key: string; readonly keyCode?: number },
  composingFlag: boolean
): boolean {
  return (
    composingFlag ||
    event.isComposing ||
    event.key === 'Process' ||
    event.keyCode === IME_PROCESS_KEY_CODE
  );
}

export function isImeStartKey(event: {
  readonly isComposing: boolean;
  readonly key: string;
  readonly keyCode?: number;
}): boolean {
  return event.isComposing || event.key === 'Process' || event.keyCode === IME_PROCESS_KEY_CODE;
}

export function isDirectTypeStartKey(event: {
  readonly key: string;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
  readonly altKey: boolean;
  readonly isComposing: boolean;
}): boolean {
  if (event.ctrlKey || event.metaKey || event.altKey || event.isComposing) return false;
  return event.key.length === 1 && event.key !== ' ';
}

/**
 * 固定三档行高各自对应的正文可见行数：36px 显 1 行，56px 显 2 行，88px 显 4 行。
 */
export function resolveRowHeightLineClamp(rowHeight: BaseGridRowHeight): 1 | 2 | 4 {
  if (rowHeight === 88) return 4;
  if (rowHeight === 56) return 2;
  return 1;
}

/**
 * 仅在列类型支持多行编辑时，按列配置、多行行高档位或现有换行符决定是否展开多行编辑器，
 * 避免单行 `<input>` 在编辑已有换行文本时悄悄丢掉换行符。
 */
export function shouldUseMultilineEditor(input: {
  readonly registration: GridCellEditorRegistration;
  readonly columnMultiline?: boolean;
  readonly rowHeight: BaseGridRowHeight;
  readonly draft: string;
}): boolean {
  if (!input.registration.supportsMultiline) return false;
  return input.columnMultiline === true || input.rowHeight > 36 || input.draft.includes('\n');
}

/**
 * 多行就地编辑器随内容增高，上限为视口主体高度的一半，且不小于当前行高。
 */
export function computeMultilineEditorMaxHeight(
  viewportHeight: number,
  rowHeight: BaseGridRowHeight
): number {
  const halfViewport = Math.floor(Math.max(0, viewportHeight) * 0.5);
  return Math.max(rowHeight, halfViewport);
}

/**
 * 当编辑行靠近视口底部、下方不足以展开多行编辑器且上方空间更宽裕时，改为向上锚定展开。
 */
export function shouldOpenMultilineEditorUpward(input: {
  readonly cellPhysicalTop: number;
  readonly physicalScrollTop: number;
  readonly viewportHeight: number;
  readonly rowHeight: BaseGridRowHeight;
  readonly maxEditorHeight: number;
}): boolean {
  const cellTopInViewport = input.cellPhysicalTop - input.physicalScrollTop;
  const spaceBelow = input.viewportHeight - cellTopInViewport;
  const spaceAbove = cellTopInViewport + input.rowHeight;
  return spaceBelow < input.maxEditorHeight && spaceAbove > spaceBelow;
}

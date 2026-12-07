import type { JsonValue } from '@app/schemas';
import type { BaseCellWriteReceipt, BaseColumnTypeId } from '@plugin/base/shared';
import type {
  GridCellEditorRegistration,
  GridCellEditorRegistry,
} from '../definitions/cellEditorRegistry';

const STRICT_NUMBER_PATTERN = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/;
const IME_PROCESS_KEY_CODE = 229;

export type GridEditCommitReason = 'enter' | 'tab' | 'shiftTab' | 'blur';

export interface GridEditSession {
  readonly rowId: string;
  readonly columnId: string;
  readonly columnType: BaseColumnTypeId;
  readonly rowIndex: number;
  readonly initialValue: JsonValue;
  readonly expectedVersion: number;
  readonly draft: string;
  readonly errorMessage: string | null;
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

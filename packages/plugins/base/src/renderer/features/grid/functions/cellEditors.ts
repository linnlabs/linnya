import type { JsonValue } from '@app/schemas';
import type {
  BaseCellWriteReceipt,
  BaseColumnTypeId,
  BaseRelationItem,
} from '@plugin/base/shared';
import type {
  GridCellDisplayContext,
  GridCellEditorRegistration,
  GridCellEditorRegistry,
  GridCellInteractionMode,
} from '../definitions/cellEditorRegistry';
import {
  defaultGridMessageTranslate,
  formatGridMessage,
  type GridTranslateFn,
} from '../definitions/gridMessages';
import type { BaseGridColumn, BaseGridRowHeight } from '../definitions/gridTypes';
import { resolveCellEditorRegistration } from './cellEditorRegistrations';

export {
  DEFAULT_GRID_CELL_EDITOR_REGISTRY,
  assigneeCellEditorRegistration,
  checkboxCellEditorRegistration,
  dateCellEditorRegistration,
  dateTimeCellEditorRegistration,
  imageCellEditorRegistration,
  fileCellEditorRegistration,
  multiSelectCellEditorRegistration,
  numberCellEditorRegistration,
  recurrenceCellEditorRegistration,
  relationCellEditorRegistration,
  resolveCellEditorRegistration,
  selectCellEditorRegistration,
  statusCellEditorRegistration,
  textCellEditorRegistration,
  urlCellEditorRegistration,
} from './cellEditorRegistrations';

const IME_PROCESS_KEY_CODE = 229;

export type GridEditCommitReason = 'enter' | 'tab' | 'shiftTab' | 'blur';

export interface GridEditConflict {
  readonly latestValue: JsonValue;
  readonly latestDisplay: string;
  readonly latestVersion: number;
  readonly rowMissing: boolean;
  readonly message?: string;
}

export interface GridEditSession {
  readonly rowId: string;
  readonly columnId: string;
  readonly columnType: BaseColumnTypeId;
  readonly column?: BaseGridColumn;
  readonly interactionMode: GridCellInteractionMode;
  readonly rowIndex: number;
  readonly initialValue: JsonValue;
  readonly expectedVersion: number;
  readonly draft: string;
  readonly draftValue: JsonValue;
  readonly filterQuery: string;
  readonly errorMessage: string | null;
  readonly conflict: GridEditConflict | null;
  /** 写入因“不允许重复”被拒时占用这个值的记录；编辑器保留输入，并提供打开该记录的入口。 */
  readonly uniqueConflict?: { readonly rowId: string };
  readonly submitting: boolean;
  readonly replaceOnEntry: boolean;
  /**
   * 关系格打开编辑时宿主已算好的目标标题。已选标签按它显示名字：候选每次最多 50 条，
   * 已选目标不在当前候选里（或候选还在加载）时不能退成目标 ID。
   */
  readonly initialRelationItems?: readonly BaseRelationItem[];
}

export interface BeginCellEditInput {
  readonly rowId: string;
  readonly columnId: string;
  readonly columnType: BaseColumnTypeId;
  readonly column?: BaseGridColumn;
  readonly rowIndex: number;
  readonly currentValue: JsonValue | undefined;
  readonly presentationText?: string;
  readonly relationItems?: readonly BaseRelationItem[];
  readonly expectedVersion: number;
  readonly readonly?: boolean;
  readonly initialText?: string;
  readonly registry: GridCellEditorRegistry;
  readonly translate?: GridTranslateFn;
}

export type PreparedEditCommit =
  | { readonly kind: 'invalid'; readonly session: GridEditSession }
  | { readonly kind: 'unchanged' }
  | { readonly kind: 'write'; readonly value: JsonValue; readonly session: GridEditSession };

export type EditWriteOutcome =
  | { readonly done: true; readonly version: number }
  | { readonly done: false; readonly session: GridEditSession };

function isSameJsonValue(a: JsonValue, b: JsonValue): boolean {
  if (a === b) return true;
  if (typeof a !== typeof b || a === null || b === null) return false;
  return JSON.stringify(a) === JSON.stringify(b);
}

export function beginCellEdit(input: BeginCellEditInput): GridEditSession | null {
  if (input.readonly) return null;
  const registration = resolveCellEditorRegistration(input.registry, input.columnType);
  if (!registration.editable) return null;

  const interactionMode: GridCellInteractionMode = registration.interactionMode ?? 'inline-text';
  if (interactionMode === 'checkbox-toggle') return null;

  const initialValue: JsonValue = input.currentValue ?? null;
  const replaceOnEntry = input.initialText !== undefined;
  if (replaceOnEntry && registration.allowDirectType === false) return null;

  const isChoiceOrRelationPopover =
    input.columnType === 'select' ||
    input.columnType === 'multi_select' ||
    input.columnType === 'status' ||
    input.columnType === 'relation';

  const displayContext: GridCellDisplayContext = {
    column: input.column,
    presentationText: input.presentationText,
    translate: input.translate,
  };
  const draft =
    replaceOnEntry && !isChoiceOrRelationPopover
      ? input.initialText
      : registration.toDraft(input.currentValue, displayContext);
  const filterQuery = replaceOnEntry && isChoiceOrRelationPopover ? input.initialText : '';

  return {
    rowId: input.rowId,
    columnId: input.columnId,
    columnType: input.columnType,
    ...(input.column ? { column: input.column } : {}),
    interactionMode,
    rowIndex: input.rowIndex,
    initialValue,
    expectedVersion: input.expectedVersion,
    draft,
    draftValue: initialValue,
    filterQuery,
    errorMessage: null,
    conflict: null,
    submitting: false,
    replaceOnEntry,
    ...(input.relationItems ? { initialRelationItems: input.relationItems } : {}),
  };
}

/** 错误说明和它附带的“打开该记录”入口一起清掉，免得下一次别的错误旁边还挂着旧链接。 */
function clearEditError({ uniqueConflict: _cleared, ...rest }: GridEditSession): GridEditSession {
  return { ...rest, errorMessage: null };
}

export function updateEditDraft(session: GridEditSession, nextDraft: string): GridEditSession {
  if (session.draft === nextDraft && session.errorMessage === null) return session;
  return { ...clearEditError(session), draft: nextDraft };
}

export function updateEditDraftValue(
  session: GridEditSession,
  nextValue: JsonValue
): GridEditSession {
  return { ...clearEditError(session), draftValue: nextValue };
}

export function updateEditFilterQuery(
  session: GridEditSession,
  nextQuery: string
): GridEditSession {
  if (session.filterQuery === nextQuery) return session;
  return { ...session, filterQuery: nextQuery };
}

export function prepareDirectValueCommit(
  session: GridEditSession,
  nextValue: JsonValue
): PreparedEditCommit {
  if (isSameJsonValue(nextValue, session.initialValue)) {
    return { kind: 'unchanged' };
  }
  return {
    kind: 'write',
    value: nextValue,
    session: { ...clearEditError(session), draftValue: nextValue, submitting: true },
  };
}

export function prepareEditCommit(
  session: GridEditSession,
  registry: GridCellEditorRegistry,
  translate?: GridTranslateFn
): PreparedEditCommit {
  if (
    session.interactionMode === 'popover' &&
    session.columnType !== 'date' &&
    session.columnType !== 'datetime'
  ) {
    return prepareDirectValueCommit(session, session.draftValue);
  }

  const registration = resolveCellEditorRegistration(registry, session.columnType);
  const parsed = registration.parseDraft(session.draft, {
    column: session.column,
    translate,
  });
  if (!parsed.ok) {
    return {
      kind: 'invalid',
      session: { ...session, submitting: false, errorMessage: parsed.message },
    };
  }

  if (isSameJsonValue(parsed.value, session.initialValue)) {
    return { kind: 'unchanged' };
  }

  return {
    kind: 'write',
    value: parsed.value,
    session: { ...clearEditError(session), draftValue: parsed.value, submitting: true },
  };
}

export function applyEditWriteReceipt(
  session: GridEditSession,
  receipt: BaseCellWriteReceipt,
  translate: GridTranslateFn = defaultGridMessageTranslate
): EditWriteOutcome {
  if (receipt.ok) return { done: true, version: receipt.result.version };
  const rest = clearEditError(session);
  if (receipt.code === 'unique_conflict' && receipt.conflict) {
    const { rowId, title } = receipt.conflict;
    return {
      done: false,
      session: {
        ...rest,
        submitting: false,
        errorMessage: formatGridMessage(translate, 'base.grid.edit.uniqueConflict', {
          title: title ?? formatGridMessage(translate, 'base.grid.edit.untitledRecord'),
        }),
        uniqueConflict: { rowId },
      },
    };
  }
  return {
    done: false,
    session: { ...rest, submitting: false, errorMessage: receipt.message },
  };
}

export function attachEditConflict(
  session: GridEditSession,
  latest: {
    readonly latestValue: JsonValue;
    readonly latestVersion: number;
    readonly presentationText?: string;
    readonly rowMissing?: boolean;
    readonly message?: string;
  },
  registry: GridCellEditorRegistry,
  translate?: GridTranslateFn
): GridEditSession {
  const registration = resolveCellEditorRegistration(registry, session.columnType);
  const message = latest.message ?? session.errorMessage ?? undefined;
  return {
    ...session,
    submitting: false,
    errorMessage: null,
    conflict: {
      latestValue: latest.latestValue,
      latestDisplay: registration.formatDisplay(latest.latestValue, {
        column: session.column,
        presentationText: latest.presentationText,
        translate,
      }),
      latestVersion: latest.latestVersion,
      rowMissing: Boolean(latest.rowMissing),
      ...(message ? { message } : {}),
    },
  };
}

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

export function resolveRowHeightLineClamp(rowHeight: BaseGridRowHeight): 1 | 2 | 4 | 6 {
  if (rowHeight === 128) return 6;
  if (rowHeight === 88) return 4;
  if (rowHeight === 56) return 2;
  return 1;
}

export function shouldUseMultilineEditor(input: {
  readonly registration: GridCellEditorRegistration;
  readonly columnMultiline?: boolean;
  readonly rowHeight: BaseGridRowHeight;
  readonly draft: string;
}): boolean {
  if (!input.registration.supportsMultiline) return false;
  // 列格式显式设为单行时按列设置走，即使行高为 56/88 也保持单行编辑器。
  if (input.columnMultiline === false) return false;
  return input.columnMultiline === true || input.rowHeight > 36 || input.draft.includes('\n');
}

export function computeMultilineEditorMaxHeight(
  viewportHeight: number,
  rowHeight: BaseGridRowHeight
): number {
  const halfViewport = Math.floor(Math.max(0, viewportHeight) * 0.5);
  return Math.max(rowHeight, halfViewport);
}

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

import { createTimer } from '@linnya/renderer-ui';
import type { JsonValue } from '@app/schemas';
import type { BaseRowWindowSource, BaseWindowRow } from '@plugin/base/shared';
import { getCurrentScope, onScopeDispose, shallowRef, type Ref } from 'vue';
import type { GridCellEditorRegistry } from '../definitions/cellEditorRegistry';
import {
  defaultGridMessageTranslate,
  formatGridMessage,
  resolveGridText,
  type GridTranslateFn,
} from '../definitions/gridMessages';
import type { BaseGridColumn, BaseQueryRowReader } from '../definitions/gridTypes';
import {
  applyEditWriteReceipt,
  attachEditConflict,
  beginCellEdit,
  extractConflictLatestSync,
  prepareConflictUseMine,
  prepareDirectValueCommit,
  prepareEditCommit,
  resolveCellEditorRegistration,
  updateEditDraft,
  updateEditDraftValue,
  updateEditFilterQuery,
  type GridEditSession,
  type PreparedEditCommit,
} from '../functions/cellEditors';
import { isStructuredColumnType } from '../functions/cellValueParsing';
import { formatGridWriteFailure } from '../functions/writeFailures';
import { cloneUndoJsonValue } from '../functions/tableUndoStack';

export interface GridCommittedCellEdit {
  readonly rowId: string;
  readonly columnId: string;
  readonly beforeValue: JsonValue;
  readonly afterValue: JsonValue;
  readonly baseVersion: number;
  readonly version: number;
}

/** 单格写入默认超时：防止 IPC 异常断开后调用永不返回，导致编辑器长期锁死在提交中。 */
export const DEFAULT_EDIT_COMMIT_TIMEOUT_MS = 15_000;

export interface GridEditControllerOptions {
  readonly source: Ref<BaseRowWindowSource>;
  /** 按给定查询读全表：冲突重读不受当前视图的筛选、排序或分组影响。 */
  readonly tableRows: Ref<BaseQueryRowReader>;
  readonly containerId: Ref<string>;
  readonly registry: Ref<GridCellEditorRegistry>;
  readonly getRow: (rowIndex: number) => BaseWindowRow | undefined;
  readonly applyConfirmedWrite: (
    rowId: string,
    columnId: string,
    value: JsonValue,
    version: number
  ) => void;
  /** 网格即时写入没有编辑器，按原始写入目标通知宿主；详情面板有自己的就地错误。 */
  readonly onDirectWriteResult?: (containerId: string, rowId: string, columnId: string, error: string | null) => void;
  readonly onCellWriteCommitted?: (edit: GridCommittedCellEdit) => void;
  readonly refreshAfterMissingRow?: () => void;
  readonly refreshAfterStructuredWrite?: () => void;
  readonly commitTimeoutMs?: number;
  readonly translate?: Ref<GridTranslateFn>;
}

type TimedResult<T> =
  | { readonly kind: 'ok'; readonly value: T }
  | { readonly kind: 'timeout' };

/**
 * 编排单元格就地编辑的进入、草稿/结构化值更新、提交写回、勾选即时切换、取消与版本冲突处理。
 * 编辑状态按稳定 rowId + columnId 持有在组件外层，行 DOM 因滚动被虚拟化回收时草稿与浮层不会中断；
 * 写入与冲突重读均带异常捕获与超时退出，避免 IPC 异常断开时编辑器停留在提交中。
 */
export function useGridEditController(options: GridEditControllerOptions) {
  const session = shallowRef<GridEditSession | null>(null);
  const transientError = shallowRef<string | null>(null);
  const timeoutMs =
    typeof options.commitTimeoutMs === 'number' && options.commitTimeoutMs > 0
      ? options.commitTimeoutMs
      : DEFAULT_EDIT_COMMIT_TIMEOUT_MS;
  const getTranslate = (): GridTranslateFn =>
    options.translate?.value ?? defaultGridMessageTranslate;

  const commitTimer = createTimer();
  let sessionGeneration = 0;
  let commitAttemptId = 0;

  function invalidatePendingAttempts(): void {
    commitAttemptId += 1;
    commitTimer.cancel();
  }

  if (getCurrentScope()) {
    onScopeDispose(() => {
      sessionGeneration += 1;
      invalidatePendingAttempts();
    });
  }

  function runWithTimeout<T>(operation: () => Promise<T>): Promise<TimedResult<T>> {
    return new Promise<TimedResult<T>>((resolve, reject) => {
      let settled = false;
      commitTimer.start(() => {
        if (settled) return;
        settled = true;
        resolve({ kind: 'timeout' });
      }, timeoutMs);

      let promise: Promise<T>;
      try {
        promise = operation();
      } catch (error) {
        commitTimer.cancel();
        if (!settled) {
          settled = true;
          reject(error);
        }
        return;
      }

      promise.then(
        value => {
          commitTimer.cancel();
          if (settled) return;
          settled = true;
          resolve({ kind: 'ok', value });
        },
        (error: unknown) => {
          commitTimer.cancel();
          if (settled) return;
          settled = true;
          reject(error);
        }
      );
    });
  }

  function formatTransportError(
    error: unknown,
    withReasonKey: 'base.grid.edit.submitFailed' | 'base.grid.edit.conflictReadFailed'
  ): string {
    const translate = getTranslate();
    if (error instanceof Error && error.message.trim().length > 0) {
      return formatGridMessage(translate, withReasonKey, {
        reason: resolveGridText(translate, error.message.trim()),
      });
    }
    return formatGridMessage(translate, 'base.grid.edit.submitUnknownError');
  }

  function startEdit(params: {
    readonly rowIndex: number;
    readonly column: BaseGridColumn;
    readonly initialText?: string;
  }): boolean {
    const row = options.getRow(params.rowIndex);
    if (!row) return false;

    const next = beginCellEdit({
      rowId: row.rowId,
      columnId: params.column.id,
      columnType: params.column.type,
      column: params.column,
      rowIndex: params.rowIndex,
      currentValue: row.cells[params.column.id],
      presentationText: row.presentation?.[params.column.id]?.text,
      relationItems: row.presentation?.[params.column.id]?.relationItems,
      expectedVersion: row.version,
      readonly: params.column.readonly,
      initialText: params.initialText,
      registry: options.registry.value,
      translate: getTranslate(),
    });
    if (!next) return false;

    transientError.value = null;
    sessionGeneration += 1;
    invalidatePendingAttempts();
    session.value = next;
    return true;
  }

  function setDraft(nextDraft: string): void {
    const current = session.value;
    if (!current || current.submitting) return;
    session.value = updateEditDraft(current, nextDraft);
  }

  function setDraftValue(nextValue: JsonValue): void {
    const current = session.value;
    if (!current || current.submitting) return;
    session.value = updateEditDraftValue(current, nextValue);
  }

  function setFilterQuery(nextQuery: string): void {
    const current = session.value;
    if (!current || current.submitting) return;
    session.value = updateEditFilterQuery(current, nextQuery);
  }

  function syncSessionColumn(column: BaseGridColumn): void {
    const current = session.value;
    if (!current || current.columnId !== column.id || current.column === column) return;
    session.value = { ...current, column };
  }

  function setSessionError(message: string | null): void {
    const current = session.value;
    if (!current) return;
    session.value = { ...current, errorMessage: message };
  }

  function cancelEdit(): void {
    if (!session.value) return;
    sessionGeneration += 1;
    invalidatePendingAttempts();
    session.value = null;
  }

  async function readLatestCellState(
    rowId: string,
    columnId: string
  ): Promise<{
    readonly latestValue: JsonValue;
    readonly latestVersion: number;
    readonly presentationText?: string;
    readonly rowMissing: boolean;
  }> {
    // 走整张表的读取入口重读，确保即使对方改动让该行离开当前筛选、排序或分组，仍能取回真实最新值与版本。
    const rows = options.tableRows.value;
    const baseQuery = { containerId: options.containerId.value, sorts: [] as const };
    const located = await rows.locate(baseQuery, rowId);
    if (located === null) {
      return { latestValue: null, latestVersion: 0, rowMissing: true };
    }
    const page = await rows.readWindow({
      ...baseQuery,
      columnIds: [columnId],
      window: { kind: 'range', start: located, limit: 1 },
    });
    const row = page.rows[0];
    if (!row || row.rowId !== rowId) {
      return { latestValue: null, latestVersion: 0, rowMissing: true };
    }
    return {
      latestValue: row.cells[columnId] ?? null,
      latestVersion: row.version,
      presentationText: row.presentation?.[columnId]?.text,
      rowMissing: false,
    };
  }

  async function executePreparedCommit(
    current: GridEditSession,
    prepared: PreparedEditCommit
  ): Promise<boolean> {
    if (prepared.kind === 'invalid') {
      session.value = prepared.session;
      return false;
    }
    if (prepared.kind === 'unchanged') {
      // 没改就不写，缓存也不碰。缓存里这一格的值本来就是会话的起点；若按“已确认写入”同步，
      // 会丢掉宿主算好的展示（关联目标标题、周期下次时刻）并把来源改成“人改的”，
      // 关联格双击后点别处就从文件名退成目标 ID。冲突后草稿恰好等于对方值的情况由
      // resolveConflictUseMine 按“用对方的”处理，不经过这里。
      sessionGeneration += 1;
      invalidatePendingAttempts();
      session.value = null;
      return true;
    }

    const request = {
      containerId: options.containerId.value,
      rowId: current.rowId,
      columnId: current.columnId,
      expectedVersion: current.expectedVersion,
      value: prepared.value,
    };
    const confirm = options.source.value.confirmCellWrite;
    if (confirm) {
      // 确认框等人操作，不能算进写入计时。确认框一弹出就抢走编辑器焦点，编辑器失焦按取消处理、推进会话代数；
      // 若拿开框前的代数比对，人点了确认也会被静默丢弃（真机上改状态格确认后状态不变）。
      // 所以先把会话交出去，视同编辑器已关闭；不确认就停在关闭状态，确认后按这次提交继续写。
      sessionGeneration += 1;
      invalidatePendingAttempts();
      session.value = null;
      const confirmed = await confirm(request);
      // 确认框是模态的，期间一般不会开新编辑；若布局刷新等已开启别的会话，以新会话为准，不再写这一格。
      if (!confirmed || session.value !== null) return false;
    }

    const myGeneration = sessionGeneration;
    commitAttemptId += 1;
    const myAttempt = commitAttemptId;
    session.value = prepared.session;

    let writeResult: TimedResult<Awaited<ReturnType<BaseRowWindowSource['writeCell']>>>;
    try {
      writeResult = await runWithTimeout(() => options.source.value.writeCell(request));
    } catch (error) {
      if (myGeneration !== sessionGeneration || myAttempt !== commitAttemptId) return false;
      session.value = {
        ...prepared.session,
        submitting: false,
        errorMessage: formatTransportError(error, 'base.grid.edit.submitFailed'),
      };
      return false;
    }

    if (myGeneration !== sessionGeneration || myAttempt !== commitAttemptId) return false;

    if (writeResult.kind === 'timeout') {
      commitAttemptId += 1;
      session.value = {
        ...prepared.session,
        submitting: false,
        errorMessage: formatGridMessage(getTranslate(), 'base.grid.edit.submitTimeout'),
      };
      return false;
    }

    const receipt = writeResult.value;
    const outcome = applyEditWriteReceipt(prepared.session, receipt, getTranslate());
    if (outcome.done) {
      // 评分可点星或键入，图片和文件也可在编辑器里重试。以同一格的提交回执为准。
      if (current.columnType === 'rating' || current.columnType === 'image' || current.columnType === 'file') {
        options.onDirectWriteResult?.(request.containerId, current.rowId, current.columnId, null);
      }
      options.applyConfirmedWrite(
        current.rowId,
        current.columnId,
        prepared.value,
        outcome.version
      );
      options.onCellWriteCommitted?.({
        rowId: current.rowId,
        columnId: current.columnId,
        beforeValue: cloneUndoJsonValue(current.initialValue),
        afterValue: cloneUndoJsonValue(prepared.value),
        baseVersion: current.expectedVersion,
        version: outcome.version,
      });
      if (isStructuredColumnType(current.columnType)) {
        // 结构化列写回后刷新宿主 presentation（例如关系目标标题、周期下次时刻）。
        options.refreshAfterStructuredWrite?.();
      }
      sessionGeneration += 1;
      invalidatePendingAttempts();
      session.value = null;
      return true;
    }

    if (!receipt.ok && receipt.code === 'version_conflict') {
      let latestResult: TimedResult<Awaited<ReturnType<typeof readLatestCellState>>>;
      try {
        latestResult = await runWithTimeout(() =>
          readLatestCellState(current.rowId, current.columnId)
        );
      } catch (error) {
        if (myGeneration !== sessionGeneration || myAttempt !== commitAttemptId) return false;
        session.value = {
          ...outcome.session,
          submitting: false,
          errorMessage: formatTransportError(error, 'base.grid.edit.conflictReadFailed'),
        };
        return false;
      }

      if (myGeneration !== sessionGeneration || myAttempt !== commitAttemptId) return false;

      if (latestResult.kind === 'timeout') {
        commitAttemptId += 1;
        session.value = {
          ...outcome.session,
          submitting: false,
          errorMessage: formatGridMessage(getTranslate(), 'base.grid.edit.conflictReadTimeout'),
        };
        return false;
      }

      session.value = attachEditConflict(
        outcome.session,
        latestResult.value,
        options.registry.value,
        getTranslate()
      );
      return false;
    }

    session.value = outcome.session;
    return false;
  }

  async function commitEdit(): Promise<boolean> {
    const current = session.value;
    if (!current) return true;
    if (current.submitting) return false;
    const prepared = prepareEditCommit(current, options.registry.value, getTranslate());
    return executePreparedCommit(current, prepared);
  }

  async function commitValue(nextValue: JsonValue): Promise<boolean> {
    const current = session.value;
    if (!current || current.submitting) return false;
    const prepared = prepareDirectValueCommit(current, nextValue);
    return executePreparedCommit(current, prepared);
  }

  /** 勾选列单击或空格/回车即时切换：直接走 writeCell，不弹出额外编辑框。 */
  async function toggleCheckboxCell(params: {
    readonly rowIndex: number;
    readonly column: BaseGridColumn;
  }): Promise<boolean> {
    if (params.column.readonly) return false;
    const reg = resolveCellEditorRegistration(options.registry.value, params.column.type);
    if (!reg.editable || reg.interactionMode !== 'checkbox-toggle') return false;
    const row = options.getRow(params.rowIndex);
    if (!row) return false;
    return writeDirectValue(row, params.column.id, !Boolean(row.cells[params.column.id]));
  }

  /**
   * 格子显示里可直接点选的部件（评分的星）：按登记项算出要写的值，直接提交，不进入编辑态。
   * 返回 null 表示没点中这类部件，调用方按普通选中处理。
   */
  function clickCellValue(params: {
    readonly rowIndex: number;
    readonly column: BaseGridColumn;
    readonly target: Element;
  }): Promise<boolean> | null {
    if (params.column.readonly) return null;
    const reg = resolveCellEditorRegistration(options.registry.value, params.column.type);
    const row = options.getRow(params.rowIndex);
    if (!reg.editable || !reg.resolveClickValue || !row) return null;
    const next = reg.resolveClickValue(params.target, row.cells[params.column.id]);
    return next === undefined ? null : writeDirectValue(row, params.column.id, next);
  }

  async function writeDirectValue(
    row: BaseWindowRow,
    columnId: string,
    nextValue: JsonValue
  ): Promise<boolean> {
    const beforeValue = cloneUndoJsonValue(row.cells[columnId]);
    transientError.value = null;
    const containerId = options.containerId.value;
    function report(message: string | null) {
      transientError.value = message;
      options.onDirectWriteResult?.(containerId, row.rowId, columnId, message);
    }

    try {
      const writeResult = await runWithTimeout(() =>
        options.source.value.writeCell({
          containerId,
          rowId: row.rowId,
          columnId,
          expectedVersion: row.version,
          value: nextValue,
        })
      );
      if (writeResult.kind === 'timeout') {
        report(formatGridMessage(getTranslate(), 'base.grid.edit.submitTimeout'));
        return false;
      }
      const receipt = writeResult.value;
      if (!receipt.ok) {
        report(formatGridWriteFailure(getTranslate(), receipt));
        return false;
      }
      report(null);
      options.applyConfirmedWrite(row.rowId, columnId, nextValue, receipt.result.version);
      options.onCellWriteCommitted?.({
        rowId: row.rowId,
        columnId,
        beforeValue,
        afterValue: cloneUndoJsonValue(nextValue),
        baseVersion: row.version,
        version: receipt.result.version,
      });
      return true;
    } catch (error) {
      report(formatTransportError(error, 'base.grid.edit.submitFailed'));
      return false;
    }
  }

  async function resolveConflictUseMine(): Promise<boolean> {
    const current = session.value;
    if (!current || current.submitting) return false;
    const promoted = prepareConflictUseMine(current);
    if (!promoted) return false;
    const prepared = prepareEditCommit(promoted, options.registry.value, getTranslate());
    if (prepared.kind === 'unchanged') {
      // 我的草稿恰好等于对方刚写的值：无需再写，结果和“用对方的”一样，把缓存推进到远端最新值和版本。
      return resolveConflictUseLatest();
    }
    session.value = promoted;
    return executePreparedCommit(promoted, prepared);
  }

  function resolveConflictUseLatest(): boolean {
    const current = session.value;
    if (!current || current.submitting) return false;
    const sync = extractConflictLatestSync(current);
    if (!sync) return false;

    sessionGeneration += 1;
    invalidatePendingAttempts();
    session.value = null;
    if (sync.rowMissing) {
      options.refreshAfterMissingRow?.();
    } else {
      options.applyConfirmedWrite(sync.rowId, sync.columnId, sync.value, sync.version);
      // 冲突重读只带回原值，写入缓存会去掉这一格的展示；结构化列要重取，否则关联格只剩目标 ID。
      if (isStructuredColumnType(current.columnType)) options.refreshAfterStructuredWrite?.();
    }
    return true;
  }

  function isEditingCell(rowId: string | null, columnId: string): boolean {
    const current = session.value;
    if (!current || rowId === null) return false;
    return current.rowId === rowId && current.columnId === columnId;
  }

  return {
    session,
    transientError,
    startEdit,
    setDraft,
    setDraftValue,
    setFilterQuery,
    syncSessionColumn,
    setSessionError,
    cancelEdit,
    commitEdit,
    commitValue,
    writeDirectValue,
    toggleCheckboxCell,
    clickCellValue,
    resolveConflictUseMine,
    resolveConflictUseLatest,
    isEditingCell,
  };
}

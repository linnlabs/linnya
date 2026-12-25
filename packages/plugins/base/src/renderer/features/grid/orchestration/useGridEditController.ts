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
  /** 写入前的实际行版本。期间别人改过这一行时，它比开始编辑时的版本新，撤销历史据此识别。 */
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
  /** version 是手里这一行可以记的版本；同一行其他格也被别人改过时仍是旧版本，等变更通知重读。 */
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

/**
 * 写入确认后，手里这一行该记哪个版本。
 * 回执只大一，说明中间没有别的写入，可以推进；大于一说明同一行的其他格也被改过，
 * 而手里还是旧值。这时保留原来的版本，让变更通知照常触发重读，不把旧值当成最新。
 */
function rowVersionAfterWrite(known: number, written: number): number {
  return written > known + 1 ? known : written;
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
  // 与编辑框的计时分开：开始或取消编辑会停掉编辑框的计时，不能连带让排队的点按永远等下去。
  const directWriteTimer = createTimer();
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

  // 点一下就写入的格子（勾选、评分）一次只写一个，后一次点按等前一次落定。同一行每写一次版本就加一，
  // 连点时各自拿点下时的行版本去写，第二次必然被当成别人改过。
  let directWrites: Promise<unknown> = Promise.resolve();
  let sessionWrite: Promise<unknown> = Promise.resolve();
  let queuedDirectWrites = 0;
  /** 排队期间写成功的行：后面的点按记着点下时的旧行，轮到它时以这里的版本和值为准。队列排空即清。 */
  const rowsWrittenWhileQueued = new Map<string, Pick<BaseWindowRow, 'version' | 'cells'>>();

  function rememberConfirmedWrite(
    rowId: string,
    columnId: string,
    value: JsonValue,
    version: number
  ): void {
    if (queuedDirectWrites === 0) return;
    const written = rowsWrittenWhileQueued.get(rowId);
    rowsWrittenWhileQueued.set(rowId, { version, cells: { ...written?.cells, [columnId]: value } });
  }

  function latestQueuedRow(row: BaseWindowRow): BaseWindowRow {
    const written = rowsWrittenWhileQueued.get(row.rowId);
    // 版本相同也要并入：同一行其他格被别人改过时版本不推进，但前一次点按写入的值已经生效。
    if (!written || written.version < row.version) return row;
    return { ...row, version: written.version, cells: { ...row.cells, ...written.cells } };
  }

  function runWithTimeout<T>(
    operation: () => Promise<T>,
    timer = commitTimer
  ): Promise<TimedResult<T>> {
    return new Promise<TimedResult<T>>((resolve, reject) => {
      let settled = false;
      timer.start(() => {
        if (settled) return;
        settled = true;
        resolve({ kind: 'timeout' });
      }, timeoutMs);

      let promise: Promise<T>;
      try {
        promise = operation();
      } catch (error) {
        timer.cancel();
        if (!settled) {
          settled = true;
          reject(error);
        }
        return;
      }

      promise.then(
        value => {
          timer.cancel();
          if (settled) return;
          settled = true;
          resolve({ kind: 'ok', value });
        },
        (error: unknown) => {
          timer.cancel();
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

  /** 接着一次先前放下的编辑，草稿和错误说明都在。行版本仍是当时的，期间别人改过就照常走版本冲突。 */
  function resumeEdit(saved: GridEditSession): void {
    transientError.value = null;
    sessionGeneration += 1;
    invalidatePendingAttempts();
    session.value = saved;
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

  function executePreparedCommit(
    current: GridEditSession,
    prepared: PreparedEditCommit
  ): Promise<boolean> {
    // 点别处的勾选或评分会先让编辑框失焦提交，点按要等这次提交落定才有正确的行版本。
    const write = runPreparedCommit(current, prepared);
    sessionWrite = write;
    return write;
  }

  async function runPreparedCommit(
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
      expectedValue: current.initialValue,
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
      const rowVersion = rowVersionAfterWrite(current.expectedVersion, outcome.version);
      rememberConfirmedWrite(current.rowId, current.columnId, prepared.value, rowVersion);
      options.applyConfirmedWrite(current.rowId, current.columnId, prepared.value, rowVersion);
      options.onCellWriteCommitted?.({
        rowId: current.rowId,
        columnId: current.columnId,
        beforeValue: cloneUndoJsonValue(current.initialValue),
        afterValue: cloneUndoJsonValue(prepared.value),
        // 单格写入恰好加一版。
        baseVersion: outcome.version - 1,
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
    return enqueueDirectWrite(row, params.column.id, current => !Boolean(current));
  }

  /** 这一格是不是点一下就写入：勾选，或当前画着星的评分。双击这种格子不进编辑框。 */
  function isClickWrittenCell(params: {
    readonly rowIndex: number;
    readonly column: BaseGridColumn;
  }): boolean {
    const reg = resolveCellEditorRegistration(options.registry.value, params.column.type);
    if (reg.interactionMode === 'checkbox-toggle') return true;
    const value = options.getRow(params.rowIndex)?.cells[params.column.id];
    return reg.offersClickValues?.(value, params.column) ?? false;
  }

  /** 指针当前是否落在评分星等单击直接写值的部件上（只判断，不写入）。 */
  function isClickWriteTarget(params: {
    readonly rowIndex: number;
    readonly column: BaseGridColumn;
    readonly target: Element;
  }): boolean {
    if (params.column.readonly) return false;
    const reg = resolveCellEditorRegistration(options.registry.value, params.column.type);
    const row = options.getRow(params.rowIndex);
    const resolveClickValue = reg.resolveClickValue;
    if (!reg.editable || !resolveClickValue || !row) return false;
    return resolveClickValue(params.target, row.cells[params.column.id]) !== undefined;
  }

  /**
   * 格子显示里可直接点选的部件（评分的星）：按登记项算出要写的值，直接提交，不进入编辑态。
   * 返回 null 表示没点中这类部件，调用方按普通选中处理。
   * 双击当一次点：第二下若也算数，双击一颗星会先设分再清空，看上去像没评上；
   * 双击当前的星则是先清空，第二下会落到已经没有星的格子上。
   */
  function clickCellValue(params: {
    readonly rowIndex: number;
    readonly column: BaseGridColumn;
    readonly target: Element;
    /** 鼠标事件的 detail：连续点在同一处的第几下。 */
    readonly clickCount: number;
  }): Promise<boolean> | null {
    if (params.column.readonly) return null;
    const reg = resolveCellEditorRegistration(options.registry.value, params.column.type);
    const row = options.getRow(params.rowIndex);
    const resolveClickValue = reg.resolveClickValue;
    if (!reg.editable || !resolveClickValue || !row) return null;
    if (params.clickCount > 1) return Promise.resolve(false);
    if (resolveClickValue(params.target, row.cells[params.column.id]) === undefined) return null;
    return enqueueDirectWrite(row, params.column.id, current =>
      resolveClickValue(params.target, current)
    );
  }

  function writeDirectValue(
    row: BaseWindowRow,
    columnId: string,
    nextValue: JsonValue
  ): Promise<boolean> {
    return enqueueDirectWrite(row, columnId, () => nextValue);
  }

  /** resolveValue 在轮到这次写入时才算，勾选和“再点一次清空”要看前一次写完后的值。 */
  async function enqueueDirectWrite(
    clickedRow: BaseWindowRow,
    columnId: string,
    resolveValue: (current: JsonValue | undefined) => JsonValue | undefined
  ): Promise<boolean> {
    queuedDirectWrites += 1;
    const write = Promise.allSettled([directWrites, sessionWrite]).then(() => {
      const row = latestQueuedRow(clickedRow);
      const nextValue = resolveValue(row.cells[columnId]);
      return nextValue === undefined ? false : runDirectWrite(row, columnId, nextValue);
    });
    directWrites = write;
    try {
      return await write;
    } finally {
      queuedDirectWrites -= 1;
      if (queuedDirectWrites === 0) rowsWrittenWhileQueued.clear();
    }
  }

  async function runDirectWrite(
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
      const writeResult = await runWithTimeout(
        () =>
          options.source.value.writeCell({
            containerId,
            rowId: row.rowId,
            columnId,
            expectedVersion: row.version,
            value: nextValue,
            expectedValue: beforeValue,
          }),
        directWriteTimer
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
      const rowVersion = rowVersionAfterWrite(row.version, receipt.result.version);
      rememberConfirmedWrite(row.rowId, columnId, nextValue, rowVersion);
      options.applyConfirmedWrite(row.rowId, columnId, nextValue, rowVersion);
      options.onCellWriteCommitted?.({
        rowId: row.rowId,
        columnId,
        beforeValue,
        afterValue: cloneUndoJsonValue(nextValue),
        baseVersion: receipt.result.version - 1,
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
      // 对方那次写入可能同时改了这一行的其他格，手里只重读了这一格：版本仍记开始编辑时的，
      // 编辑结束后放行的变更通知会重读整行。
      options.applyConfirmedWrite(sync.rowId, sync.columnId, sync.value, current.expectedVersion);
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
    resumeEdit,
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
    isClickWriteTarget,
    isClickWrittenCell,
    resolveConflictUseMine,
    resolveConflictUseLatest,
    isEditingCell,
  };
}

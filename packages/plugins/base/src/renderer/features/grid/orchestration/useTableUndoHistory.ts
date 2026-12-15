import type { JsonValue } from '@app/schemas';
import type { BaseRowWindowSource } from '@plugin/base/shared';
import { computed, onScopeDispose, shallowRef, watch, type Ref, type ShallowRef } from 'vue';
import {
  defaultGridMessageTranslate,
  formatColumnUndoConflict,
  isColumnUndoConflict,
  formatGridMessage,
  resolveGridText,
  type GridTranslateFn,
} from '../definitions/gridMessages';
import {
  TABLE_UNDO_MAX_STEPS,
  createTableUndoStackState,
  pushTableUndoStep,
  releaseTableUndoStep,
  syncRowVersionAcrossStacks,
  type TableUndoCellEntry,
  type TableUndoRowVersion,
  type TableUndoStackState,
  type TableUndoStep,
} from '../functions/tableUndoStack';
import { taskColumnChangeNotice } from '../functions/taskColumns';

export interface GridUndoToolbarState {
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  readonly busy: boolean;
}

export type TablePendingDeletePrompt =
  | {
      readonly kind: 'column';
      readonly columnLabel: string;
      readonly changeId: string;
    }
  | {
      readonly kind: 'rows';
      readonly count: number;
    };

export interface TableUndoRunResult {
  readonly performed: boolean;
  readonly appliedCount: number;
  readonly skippedCount: number;
  readonly notice: string | null;
}

export interface UseTableUndoHistoryOptions {
  readonly containerId: Ref<string>;
  readonly source: Ref<BaseRowWindowSource | undefined>;
  readonly translate?: Ref<GridTranslateFn>;
  readonly getLayoutRevision?: () => number;
  readonly updateLayoutRevision?: (revision: number) => void;
  readonly onApplyConfirmedCellWrite?: (
    rowId: string,
    columnId: string,
    value: JsonValue,
    version: number
  ) => void;
  readonly onAfterApply?: (info: {
    readonly structural: boolean;
    readonly restoredDelete: boolean;
    readonly removedColumnIds: readonly string[];
    readonly restoredColumnIds: readonly string[];
  }) => void;
}

interface TableUndoBucket {
  readonly state: TableUndoStackState;
  readonly canUndo: ShallowRef<boolean>;
  readonly canRedo: ShallowRef<boolean>;
  readonly busy: ShallowRef<boolean>;
  readonly notice: ShallowRef<string | null>;
  readonly noticeIsError: ShallowRef<boolean>;
  readonly deletePrompt: ShallowRef<TablePendingDeletePrompt | null>;
  refCount: number;
}

const tableUndoBuckets = new Map<string, TableUndoBucket>();

function syncBucketFlags(bucket: TableUndoBucket): void {
  bucket.canUndo.value = bucket.state.undoStack.length > 0;
  bucket.canRedo.value = bucket.state.redoStack.length > 0;
}

function deriveDeletePromptForStep(step: TableUndoStep): TablePendingDeletePrompt | null {
  if (step.kind === 'deleteRows' && step.rows.length > 0) {
    return { kind: 'rows', count: step.rows.length };
  }
  if (step.kind === 'columnChange' && step.operation === 'remove') {
    return { kind: 'column', columnLabel: step.columnLabel, changeId: step.changeId };
  }
  return null;
}

function getOrCreateBucket(containerId: string): TableUndoBucket {
  let bucket = tableUndoBuckets.get(containerId);
  if (!bucket) {
    bucket = {
      state: createTableUndoStackState(),
      canUndo: shallowRef(false),
      canRedo: shallowRef(false),
      busy: shallowRef(false),
      notice: shallowRef<string | null>(null),
      noticeIsError: shallowRef(true),
      deletePrompt: shallowRef<TablePendingDeletePrompt | null>(null),
      refCount: 0,
    };
    tableUndoBuckets.set(containerId, bucket);
  }
  return bucket;
}

function retainBucket(containerId: string): TableUndoBucket {
  const bucket = getOrCreateBucket(containerId);
  bucket.refCount += 1;
  return bucket;
}

function releaseBucket(containerId: string): void {
  const bucket = tableUndoBuckets.get(containerId);
  if (!bucket) return;
  bucket.refCount = Math.max(0, bucket.refCount - 1);
  if (bucket.refCount === 0) {
    // 微任务回收：同一表内在表格/看板/画廊之间切视图时 refCount 在同一帧内回升，保留撤销历史；
    // 真正关闭表文档后 refCount 保持为 0，立即清空该表的内存撤销栈。
    void Promise.resolve().then(() => {
      const current = tableUndoBuckets.get(containerId);
      if (current && current.refCount === 0) {
        tableUndoBuckets.delete(containerId);
      }
    });
  }
}

/**
 * 供详情面板、宿主新增行等与当前表共享同一 `containerId` 的写入口写入撤销历史。
 * 若当前表正在执行撤销/重做回写，则忽略避免二次入栈。
 */
export function recordTableUndoStep(
  containerId: string,
  step: TableUndoStep,
  maxSteps: number = TABLE_UNDO_MAX_STEPS
): void {
  if (!containerId) return;
  const bucket = tableUndoBuckets.get(containerId);
  if (!bucket || bucket.busy.value) return;
  pushTableUndoStep(bucket.state, step, maxSteps);
  bucket.notice.value = null;
  bucket.noticeIsError.value = true;
  bucket.deletePrompt.value = deriveDeletePromptForStep(step);
  syncBucketFlags(bucket);
}

/** 供宿主在关闭表文档或重置测试时显式立即清空某张表的内存撤销历史。 */
export function clearTableUndoHistory(containerId: string): void {
  tableUndoBuckets.delete(containerId);
}

/** 查询当前表是否已创建内存撤销历史桶（供测试验证关表即清）。 */
export function hasTableUndoHistory(containerId: string): boolean {
  return tableUndoBuckets.has(containerId);
}

function isConflictFailureCode(code: string): boolean {
  return (
    code === 'version_conflict' ||
    code === 'revision_conflict' ||
    code === 'not_found' ||
    code === 'record_unavailable' ||
    code === 'user_interface_required'
  );
}

interface ApplyOutcome {
  readonly appliedCount: number;
  readonly skippedCount: number;
  readonly errorMessage: string | null;
  readonly conflictNotice?: string | null;
  /** 成功但要告诉人的结果，例如撤销删除时本表已有同类任务列，只恢复成普通列。 */
  readonly infoNotice?: string | null;
  /** 后端一次性撤回（如列 changeId undo）不支持重做时不压入 redoStack。 */
  readonly pushToOppositeStack?: boolean;
  /** 永久冲突类错误（如 undo_conflict）不重新放回原栈，但展示错误提示。 */
  readonly discardOnFailure?: boolean;
  /** 后端已移除但宿主布局尚未重载的列 ID，避免旧投影立即触发 readWindow 报错。 */
  readonly removedColumnIds?: readonly string[];
  /** 后端已恢复的列 ID，用于解除暂挂移除过滤。 */
  readonly restoredColumnIds?: readonly string[];
}

/**
 * 表文档级内存撤销/重做编排器：
 * - 按 `containerId` 保存在内存中，至少保留 50 步（默认 100 步），关表即清；
 * - 撤销/重做带当前跟踪行版本写回，遇外部并发改动（version_conflict）自动逐行跳过并提示，绝不强行覆盖。
 */
export function useTableUndoHistory(options: UseTableUndoHistoryOptions) {
  const getTranslate = (): GridTranslateFn =>
    options.translate?.value ?? defaultGridMessageTranslate;

  let activeContainerId = options.containerId.value;
  const bucketRef = shallowRef<TableUndoBucket>(retainBucket(activeContainerId));

  watch(options.containerId, nextId => {
    if (nextId === activeContainerId) return;
    releaseBucket(activeContainerId);
    activeContainerId = nextId;
    bucketRef.value = retainBucket(nextId);
  });

  onScopeDispose(() => {
    releaseBucket(activeContainerId);
  });

  const toolbarState = computed<GridUndoToolbarState>(() => ({
    canUndo: bucketRef.value.canUndo.value,
    canRedo: bucketRef.value.canRedo.value,
    busy: bucketRef.value.busy.value,
  }));

  const notice = computed<string | null>(() => bucketRef.value.notice.value);
  const noticeIsError = computed<boolean>(() => bucketRef.value.noticeIsError.value);
  const deletePrompt = computed<TablePendingDeletePrompt | null>(
    () => bucketRef.value.deletePrompt.value
  );

  function clearNotice(): void {
    bucketRef.value.notice.value = null;
    bucketRef.value.noticeIsError.value = true;
  }

  function clearDeletePrompt(): void {
    bucketRef.value.deletePrompt.value = null;
  }

  function recordStep(step: TableUndoStep): void {
    const bucket = bucketRef.value;
    if (bucket.busy.value) return;
    pushTableUndoStep(bucket.state, step, TABLE_UNDO_MAX_STEPS);
    bucket.notice.value = null;
    bucket.noticeIsError.value = true;
    bucket.deletePrompt.value = deriveDeletePromptForStep(step);
    syncBucketFlags(bucket);
  }

  function currentLayoutRevision(): number {
    if (options.getLayoutRevision) return options.getLayoutRevision();
    return options.source.value?.layoutTarget?.expectedLayoutRevision ?? 0;
  }

  function getPendingColumnUndo(): {
    readonly changeId: string;
    readonly columnLabel: string;
    readonly operation: 'rename' | 'options' | 'changeType' | 'duplicate' | 'remove';
  } | null {
    const stack = bucketRef.value.state.undoStack;
    const top = stack[stack.length - 1];
    if (!top || top.kind !== 'columnChange') return null;
    return {
      changeId: top.changeId,
      columnLabel: top.columnLabel,
      operation: top.operation,
    };
  }

  async function applyColumnStep(
    step: Extract<
      TableUndoStep,
      { kind: 'columnChange' | 'columnFormat' | 'columnDisplay' | 'columnCreate' }
    >,
    direction: 'undo' | 'redo'
  ): Promise<ApplyOutcome> {
    const translate = getTranslate();
    const ops = options.source.value?.columnOperations;
    if (!ops) {
      return {
        appliedCount: 0,
        skippedCount: 0,
        errorMessage: formatGridMessage(translate, 'base.grid.column.operationsUnavailable'),
      };
    }
    const containerId = options.containerId.value;
    const expectedLayoutRevision = currentLayoutRevision();

    if (step.kind === 'columnChange') {
      if (direction !== 'undo') {
        return { appliedCount: 0, skippedCount: 0, errorMessage: null, pushToOppositeStack: false };
      }
      const receipt = await ops.apply({
        kind: 'undo',
        containerId,
        changeId: step.changeId,
        expectedLayoutRevision,
      });
      if (!receipt.ok) {
        if (isColumnUndoConflict(receipt.code)) {
          return {
            appliedCount: 0,
            skippedCount: 0,
            errorMessage: formatColumnUndoConflict(translate, receipt.code),
            discardOnFailure: true,
          };
        }
        return {
          appliedCount: 0,
          skippedCount: 0,
          errorMessage: resolveGridText(translate, receipt.message),
        };
      }
      options.updateLayoutRevision?.(receipt.result.revision);
      return {
        appliedCount: 1,
        skippedCount: 0,
        errorMessage: null,
        infoNotice: taskColumnChangeNotice(translate, receipt.result),
        pushToOppositeStack: false,
        ...(step.operation === 'duplicate' ? { removedColumnIds: [step.columnId] } : {}),
        ...(step.operation === 'remove' ? { restoredColumnIds: [step.columnId] } : {}),
      };
    }

    if (step.kind === 'columnFormat') {
      const targetFormat = direction === 'undo' ? step.beforeFormat : step.afterFormat;
      const receipt = await ops.apply({
        kind: 'format',
        containerId,
        columnId: step.columnId,
        ...(step.tagId ? { tagId: step.tagId } : {}),
        settings: targetFormat,
        expectedLayoutRevision,
      });
      if (!receipt.ok) {
        return {
          appliedCount: 0,
          skippedCount: 0,
          errorMessage: resolveGridText(translate, receipt.message),
        };
      }
      options.updateLayoutRevision?.(receipt.result.revision);
      return { appliedCount: 1, skippedCount: 0, errorMessage: null };
    }

    if (step.kind === 'columnDisplay') {
      const targetDisplay = direction === 'undo' ? step.beforeDisplay : step.afterDisplay;
      const receipt = await ops.apply({
        kind: 'display',
        containerId,
        columnId: step.columnId,
        ...(step.tagId ? { tagId: step.tagId } : {}),
        choiceDisplay: targetDisplay,
        expectedLayoutRevision,
      });
      if (!receipt.ok) {
        return {
          appliedCount: 0,
          skippedCount: 0,
          errorMessage: resolveGridText(translate, receipt.message),
        };
      }
      options.updateLayoutRevision?.(receipt.result.revision);
      return { appliedCount: 1, skippedCount: 0, errorMessage: null };
    }

    // step.kind === 'columnCreate'
    // 同一次提交建出的几列逐列处理；中途失败时已处理的列留下标记，这一步留在原栈，再按一次接着处理剩下的列。
    // 每处理一列布局版本加一，下一列用上一列回执里的版本；看板、画廊的撤销没有接回写版本的入口，不能每次重读。
    let revision = expectedLayoutRevision;
    const removedColumnIds: string[] = [];
    const restoredColumnIds: string[] = [];
    if (direction === 'undo') {
      for (const column of [...step.columns].reverse()) {
        if (column.redoChangeId) continue;
        const receipt = await ops.apply({
          kind: 'remove',
          containerId,
          columnId: column.columnId,
          ...(step.tagId ? { tagId: step.tagId } : {}),
          expectedLayoutRevision: revision,
        });
        if (!receipt.ok) {
          return {
            appliedCount: 0,
            skippedCount: 0,
            errorMessage: resolveGridText(translate, receipt.message),
            removedColumnIds,
          };
        }
        revision = receipt.result.revision;
        options.updateLayoutRevision?.(revision);
        column.redoChangeId = receipt.result.changeId;
        removedColumnIds.push(column.columnId);
      }
      return {
        appliedCount: 1,
        skippedCount: 0,
        errorMessage: null,
        pushToOppositeStack: step.columns.some(column => Boolean(column.redoChangeId)),
        removedColumnIds,
      };
    }

    const notices = new Set<string>();
    for (const column of step.columns) {
      if (!column.redoChangeId) continue;
      const redoReceipt = await ops.apply({
        kind: 'undo',
        containerId,
        changeId: column.redoChangeId,
        expectedLayoutRevision: revision,
      });
      if (!redoReceipt.ok) {
        return {
          appliedCount: 0,
          skippedCount: 0,
          errorMessage: resolveGridText(translate, redoReceipt.message),
          restoredColumnIds,
        };
      }
      revision = redoReceipt.result.revision;
      options.updateLayoutRevision?.(revision);
      column.redoChangeId = null;
      restoredColumnIds.push(column.columnId);
      const notice = taskColumnChangeNotice(translate, redoReceipt.result);
      if (notice) notices.add(notice);
    }
    if (restoredColumnIds.length === 0) {
      return { appliedCount: 0, skippedCount: 0, errorMessage: null, pushToOppositeStack: false };
    }
    return {
      appliedCount: 1,
      skippedCount: 0,
      errorMessage: null,
      infoNotice: notices.size > 0 ? [...notices].join('') : null,
      restoredColumnIds,
    };
  }

  async function applyCellEntries(
    bucket: TableUndoBucket,
    entries: readonly TableUndoCellEntry[],
    direction: 'undo' | 'redo'
  ): Promise<ApplyOutcome> {
    let appliedCount = 0;
    let skippedCount = 0;
    let errorMessage: string | null = null;
    const candidates: TableUndoCellEntry[] = [];

    for (const entry of entries) {
      if (entry.externalConflict) {
        skippedCount += 1;
      } else {
        candidates.push(entry);
      }
    }
    if (candidates.length === 0) {
      return { appliedCount, skippedCount, errorMessage };
    }

    const source = options.source.value;
    if (!source) {
      return {
        appliedCount,
        skippedCount,
        errorMessage: formatGridMessage(
          getTranslate(),
          direction === 'undo' ? 'base.grid.undo.unavailable' : 'base.grid.redo.unavailable'
        ),
      };
    }
    const containerId = options.containerId.value;
    const writeCells = source.operations?.writeCells;

    if (writeCells) {
      const toInputs = (list: readonly TableUndoCellEntry[]) =>
        list.map(c => ({
          rowId: c.rowId,
          columnId: c.columnId,
          expectedVersion: c.version,
          value: direction === 'undo' ? c.beforeValue : c.afterValue,
        }));

      // 任务状态的整批撤销同样要在一个事务里，不能跳过冲突行后留下半批新状态。
      const atomicStatus = entries.every(item => item.columnId === source.taskStatusId);
      if (atomicStatus && skippedCount) return { appliedCount: 0, skippedCount: entries.length, errorMessage: null };
      const rowChunks: TableUndoCellEntry[][] = [];
      let currentChunk: TableUndoCellEntry[] = [];
      let currentChunkRowIds = new Set<string>();
      for (const entry of candidates) {
        if (!atomicStatus && !currentChunkRowIds.has(entry.rowId) && currentChunkRowIds.size >= 500) {
          rowChunks.push(currentChunk);
          currentChunk = [];
          currentChunkRowIds = new Set<string>();
        }
        currentChunk.push(entry);
        currentChunkRowIds.add(entry.rowId);
      }
      if (currentChunk.length > 0) {
        rowChunks.push(currentChunk);
      }

      for (const chunk of rowChunks) {
        const firstTry = await writeCells({ containerId, cells: toInputs(chunk) });
        if (firstTry.ok) {
          const versionByRow = new Map<string, { from: number; to: number }>();
          for (let i = 0; i < firstTry.result.length; i += 1) {
            const item = firstTry.result[i];
            const src = chunk[i];
            if (src && !versionByRow.has(item.rowId)) {
              versionByRow.set(item.rowId, { from: src.version, to: item.version });
            }
            options.onApplyConfirmedCellWrite?.(item.rowId, item.columnId, item.value, item.version);
          }
          for (const [rowId, ver] of versionByRow.entries()) {
            syncRowVersionAcrossStacks(bucket.state, rowId, ver.from, ver.to);
          }
          appliedCount += chunk.length;
          continue;
        }

        if (atomicStatus || !isConflictFailureCode(firstTry.code)) {
          return {
            appliedCount,
            skippedCount,
            errorMessage: resolveGridText(getTranslate(), firstTry.message),
          };
        }

        // 整批遇到版本冲突时按行降级写入：未冲突行照常撤回，被外部改动过的行跳过并计格数。
        const byRow = new Map<string, TableUndoCellEntry[]>();
        for (const c of chunk) {
          const list = byRow.get(c.rowId);
          if (list) list.push(c);
          else byRow.set(c.rowId, [c]);
        }

        for (const [rowId, rowEntries] of byRow.entries()) {
          if (byRow.size === 1) {
            skippedCount += rowEntries.length;
            continue;
          }
          const rowTry = await writeCells({ containerId, cells: toInputs(rowEntries) });
          if (rowTry.ok) {
            const fromVer = rowEntries[0].version;
            const toVer = rowTry.result[0]?.version ?? fromVer + 1;
            for (const item of rowTry.result) {
              options.onApplyConfirmedCellWrite?.(item.rowId, item.columnId, item.value, item.version);
            }
            syncRowVersionAcrossStacks(bucket.state, rowId, fromVer, toVer);
            appliedCount += rowEntries.length;
          } else if (isConflictFailureCode(rowTry.code)) {
            skippedCount += rowEntries.length;
          } else {
            errorMessage ??= resolveGridText(getTranslate(), rowTry.message);
          }
        }
      }
      return { appliedCount, skippedCount, errorMessage };
    }

    // 仅提供单格 writeCell 时按行顺序写回并追踪行版本。
    const byRow = new Map<string, TableUndoCellEntry[]>();
    for (const c of candidates) {
      const list = byRow.get(c.rowId);
      if (list) list.push(c);
      else byRow.set(c.rowId, [c]);
    }
    for (const [rowId, rowEntries] of byRow.entries()) {
      let currentVer = rowEntries[0].version;
      const initialVer = currentVer;
      let anyWritten = false;
      for (let i = 0; i < rowEntries.length; i += 1) {
        const entry = rowEntries[i];
        const targetVal = direction === 'undo' ? entry.beforeValue : entry.afterValue;
        const receipt = await source.writeCell({
          containerId,
          rowId,
          columnId: entry.columnId,
          expectedVersion: currentVer,
          value: targetVal,
        });
        if (receipt.ok) {
          currentVer = receipt.result.version;
          anyWritten = true;
          appliedCount += 1;
          options.onApplyConfirmedCellWrite?.(rowId, entry.columnId, targetVal, currentVer);
        } else if (isConflictFailureCode(receipt.code)) {
          skippedCount += rowEntries.length - i;
          break;
        } else {
          errorMessage ??= resolveGridText(getTranslate(), receipt.message);
          break;
        }
      }
      if (anyWritten) {
        syncRowVersionAcrossStacks(bucket.state, rowId, initialVer, currentVer);
      }
    }

    return { appliedCount, skippedCount, errorMessage };
  }

  async function applyDeleteRows(
    bucket: TableUndoBucket,
    rows: readonly TableUndoRowVersion[]
  ): Promise<ApplyOutcome> {
    const ops = options.source.value?.operations;
    const containerId = options.containerId.value;
    if (!ops?.deleteRow && !ops?.deleteRows) {
      return {
        appliedCount: 0,
        skippedCount: 0,
        errorMessage: formatGridMessage(getTranslate(), 'base.grid.undo.unavailable'),
      };
    }

    let appliedCount = 0;
    let skippedCount = 0;
    let errorMessage: string | null = null;
    const candidates: TableUndoRowVersion[] = [];
    for (const row of rows) {
      if (row.externalConflict) skippedCount += 1;
      else candidates.push(row);
    }
    if (candidates.length === 0) return { appliedCount, skippedCount, errorMessage };

    if (ops.deleteRows) {
      const batch = await ops.deleteRows({
        containerId,
        rows: candidates.map(r => ({ rowId: r.rowId, expectedVersion: r.version })),
      });
      if (batch.ok) {
        for (let i = 0; i < batch.result.length; i += 1) {
          const res = batch.result[i];
          const src = candidates[i];
          if (src) syncRowVersionAcrossStacks(bucket.state, res.rowId, src.version, res.version);
        }
        return { appliedCount: candidates.length, skippedCount, errorMessage };
      }
      if (!isConflictFailureCode(batch.code)) {
        return {
          appliedCount,
          skippedCount,
          errorMessage: resolveGridText(getTranslate(), batch.message),
        };
      }
      if (candidates.length === 1) {
        return { appliedCount, skippedCount: skippedCount + 1, errorMessage };
      }
    }

    for (const row of candidates) {
      const receipt = await ops.deleteRow({
        containerId,
        rowId: row.rowId,
        expectedVersion: row.version,
      });
      if (receipt.ok) {
        syncRowVersionAcrossStacks(bucket.state, row.rowId, row.version, receipt.result.version);
        appliedCount += 1;
      } else if (isConflictFailureCode(receipt.code)) {
        skippedCount += 1;
      } else {
        errorMessage ??= resolveGridText(getTranslate(), receipt.message);
      }
    }
    return { appliedCount, skippedCount, errorMessage };
  }

  async function applyRestoreRows(
    bucket: TableUndoBucket,
    rows: readonly TableUndoRowVersion[]
  ): Promise<ApplyOutcome> {
    if (rows.length === 0) {
      return { appliedCount: 0, skippedCount: 0, errorMessage: null };
    }
    const ops = options.source.value?.operations;
    const containerId = options.containerId.value;
    const batchMode = rows.length > 1 || Boolean(ops?.restoreRows);

    if (batchMode) {
      if (rows.length > 1 && !ops?.restoreRows) {
        return {
          appliedCount: 0,
          skippedCount: 0,
          errorMessage: formatGridMessage(getTranslate(), 'base.grid.row.restoreBatchUnavailable'),
        };
      }
      if (rows.some(row => row.externalConflict)) {
        return {
          appliedCount: 0,
          skippedCount: rows.length,
          errorMessage: null,
          conflictNotice: formatGridMessage(getTranslate(), 'base.grid.row.restoreBatchConflict', {
            count: rows.length,
          }),
        };
      }
      if (ops?.restoreRows) {
        const batch = await ops.restoreRows({
          containerId,
          rows: rows.map(row => ({ rowId: row.rowId, expectedVersion: row.version })),
        });
        if (batch.ok) {
          for (let i = 0; i < batch.result.length; i += 1) {
            const res = batch.result[i];
            const src = rows[i];
            if (src) {
              syncRowVersionAcrossStacks(bucket.state, res.rowId, src.version, res.version);
            }
          }
          return { appliedCount: batch.result.length, skippedCount: 0, errorMessage: null };
        }
        if (isConflictFailureCode(batch.code)) {
          return {
            appliedCount: 0,
            skippedCount: rows.length,
            errorMessage: null,
            conflictNotice: formatGridMessage(getTranslate(), 'base.grid.row.restoreBatchConflict', {
              count: rows.length,
            }),
          };
        }
        return {
          appliedCount: 0,
          skippedCount: 0,
          errorMessage: resolveGridText(getTranslate(), batch.message),
        };
      }
    }

    const restoreRow = ops?.restoreRow;
    if (!restoreRow) {
      return {
        appliedCount: 0,
        skippedCount: 0,
        errorMessage: formatGridMessage(getTranslate(), 'base.grid.row.restoreUnavailable'),
      };
    }

    const single = rows[0];
    if (single.externalConflict) {
      return { appliedCount: 0, skippedCount: 1, errorMessage: null };
    }
    const receipt = await restoreRow({
      containerId,
      rowId: single.rowId,
      expectedVersion: single.version,
    });
    if (receipt.ok) {
      syncRowVersionAcrossStacks(
        bucket.state,
        single.rowId,
        single.version,
        receipt.result.version);
      return { appliedCount: 1, skippedCount: 0, errorMessage: null };
    }
    if (isConflictFailureCode(receipt.code)) {
      return { appliedCount: 0, skippedCount: 1, errorMessage: null };
    }
    return {
      appliedCount: 0,
      skippedCount: 0,
      errorMessage: resolveGridText(getTranslate(), receipt.message),
    };
  }

  async function applyMoveRows(
    bucket: TableUndoBucket,
    step: Extract<TableUndoStep, { readonly kind: 'moveRows' }>,
    direction: 'undo' | 'redo'
  ): Promise<ApplyOutcome> {
    const ops = options.source.value?.operations;
    const containerId = options.containerId.value;
    if (!ops?.moveRow && !ops?.moveRows) {
      return {
        appliedCount: 0,
        skippedCount: 0,
        errorMessage: formatGridMessage(getTranslate(), 'base.grid.row.reorderUnavailable'),
      };
    }
    if (step.rows.some(r => r.externalConflict)) {
      return { appliedCount: 0, skippedCount: step.rows.length, errorMessage: null };
    }
    const targetAfterRowId = direction === 'undo' ? step.previousAfterRowId : step.nextAfterRowId;
    const runMove = async (afterRowId: string | null) =>
      ops.moveRows
        ? ops.moveRows({
            containerId,
            rows: step.rows.map(r => ({ rowId: r.rowId, expectedVersion: r.version })),
            afterRowId,
          })
        : ops.moveRow({
            containerId,
            rowId: step.rows[0].rowId,
            expectedVersion: step.rows[0].version,
            afterRowId,
          });

    let receipt = await runMove(targetAfterRowId);
    // 若锚点前置行已被删但待移动行版本未变，则退回到表首落位而非强行覆盖。
    if (!receipt.ok && receipt.code === 'record_unavailable' && targetAfterRowId !== null) {
      receipt = await runMove(null);
    }
    if (receipt.ok) {
      const results = Array.isArray(receipt.result) ? receipt.result : [receipt.result];
      for (let i = 0; i < results.length; i += 1) {
        const res = results[i];
        const src = step.rows[i];
        if (src) syncRowVersionAcrossStacks(bucket.state, res.rowId, src.version, res.version);
      }
      return { appliedCount: step.rows.length, skippedCount: 0, errorMessage: null };
    }
    if (isConflictFailureCode(receipt.code)) {
      return { appliedCount: 0, skippedCount: step.rows.length, errorMessage: null };
    }
    return {
      appliedCount: 0,
      skippedCount: 0,
      errorMessage: resolveGridText(getTranslate(), receipt.message),
    };
  }

  async function applyMoveBoardCard(
    bucket: TableUndoBucket,
    step: Extract<TableUndoStep, { readonly kind: 'moveBoardCard' }>,
    direction: 'undo' | 'redo'
  ): Promise<ApplyOutcome> {
    if (step.externalConflict) {
      return { appliedCount: 0, skippedCount: 1, errorMessage: null };
    }
    const moveBoardCard = options.source.value?.operations?.moveBoardCard;
    const containerId = options.containerId.value;
    const targetValue = direction === 'undo' ? step.beforeValue : step.afterValue;
    const targetAfterRowId = direction === 'undo' ? step.previousAfterRowId : step.nextAfterRowId;

    if (moveBoardCard) {
      let receipt = await moveBoardCard({
        containerId,
        rowId: step.rowId,
        columnId: step.columnId,
        expectedVersion: step.version,
        value: targetValue,
        afterRowId: targetAfterRowId,
      });
      if (!receipt.ok && receipt.code === 'record_unavailable' && targetAfterRowId !== null) {
        receipt = await moveBoardCard({
          containerId,
          rowId: step.rowId,
          columnId: step.columnId,
          expectedVersion: step.version,
          value: targetValue,
          afterRowId: null,
        });
      }
      if (receipt.ok) {
        syncRowVersionAcrossStacks(bucket.state, step.rowId, step.version, receipt.result.version);
        options.onApplyConfirmedCellWrite?.(
          step.rowId,
          step.columnId,
          targetValue,
          receipt.result.version
        );
        return { appliedCount: 1, skippedCount: 0, errorMessage: null };
      }
      if (isConflictFailureCode(receipt.code)) {
        return { appliedCount: 0, skippedCount: 1, errorMessage: null };
      }
      return {
        appliedCount: 0,
        skippedCount: 0,
        errorMessage: resolveGridText(getTranslate(), receipt.message),
      };
    }

    const source = options.source.value;
    if (!source) {
      return {
        appliedCount: 0,
        skippedCount: 0,
        errorMessage: formatGridMessage(
          getTranslate(),
          direction === 'undo' ? 'base.grid.undo.unavailable' : 'base.grid.redo.unavailable'
        ),
      };
    }
    const receipt = await source.writeCell({
      containerId,
      rowId: step.rowId,
      columnId: step.columnId,
      expectedVersion: step.version,
      value: targetValue,
    });
    if (receipt.ok) {
      syncRowVersionAcrossStacks(bucket.state, step.rowId, step.version, receipt.result.version);
      options.onApplyConfirmedCellWrite?.(
        step.rowId,
        step.columnId,
        targetValue,
        receipt.result.version
      );
      return { appliedCount: 1, skippedCount: 0, errorMessage: null };
    }
    if (isConflictFailureCode(receipt.code)) {
      return { appliedCount: 0, skippedCount: 1, errorMessage: null };
    }
    return {
      appliedCount: 0,
      skippedCount: 0,
      errorMessage: resolveGridText(getTranslate(), receipt.message),
    };
  }

  async function runDirection(direction: 'undo' | 'redo'): Promise<TableUndoRunResult> {
    const bucket = bucketRef.value;
    if (bucket.busy.value) {
      return { performed: false, appliedCount: 0, skippedCount: 0, notice: null };
    }
    const sourceStack = direction === 'undo' ? bucket.state.undoStack : bucket.state.redoStack;
    const targetStack = direction === 'undo' ? bucket.state.redoStack : bucket.state.undoStack;
    const step = sourceStack.pop();
    if (!step) {
      syncBucketFlags(bucket);
      return { performed: false, appliedCount: 0, skippedCount: 0, notice: null };
    }

    bucket.busy.value = true;
    bucket.notice.value = null;
    bucket.deletePrompt.value = null;
    let appliedCount = 0;
    let skippedCount = 0;
    let errorMessage: string | null = null;
    let conflictNotice: string | null = null;
    let infoNotice: string | null = null;
    let structural = false;
    let restoredDelete = false;
    let pushToOppositeStack = true;
    let discardOnFailure = false;
    let removedColumnIds: readonly string[] = [];
    let restoredColumnIds: readonly string[] = [];

    try {
      if (step.kind === 'cellWrites') {
        const res = await applyCellEntries(bucket, step.cells, direction);
        appliedCount = res.appliedCount;
        skippedCount = res.skippedCount;
        errorMessage = res.errorMessage;
        conflictNotice = res.conflictNotice ?? null;
      } else if (step.kind === 'pasteAppend') {
        structural = true;
        if (direction === 'undo') {
          const cellRes = await applyCellEntries(bucket, step.existingCells, 'undo');
          const rowRes = await applyDeleteRows(bucket, step.createdRows);
          appliedCount = cellRes.appliedCount + rowRes.appliedCount;
          skippedCount = cellRes.skippedCount + rowRes.skippedCount;
          errorMessage = cellRes.errorMessage ?? rowRes.errorMessage;
          conflictNotice = cellRes.conflictNotice ?? rowRes.conflictNotice ?? null;
        } else {
          const rowRes = await applyRestoreRows(bucket, step.createdRows);
          const cellRes = await applyCellEntries(bucket, step.existingCells, 'redo');
          appliedCount = rowRes.appliedCount + cellRes.appliedCount;
          skippedCount = rowRes.skippedCount + cellRes.skippedCount;
          errorMessage = rowRes.errorMessage ?? cellRes.errorMessage;
          conflictNotice = rowRes.conflictNotice ?? cellRes.conflictNotice ?? null;
        }
      } else if (step.kind === 'addRows') {
        structural = true;
        const res =
          direction === 'undo'
            ? await applyDeleteRows(bucket, step.rows)
            : await applyRestoreRows(bucket, step.rows);
        appliedCount = res.appliedCount;
        skippedCount = res.skippedCount;
        errorMessage = res.errorMessage;
        conflictNotice = res.conflictNotice ?? null;
      } else if (step.kind === 'deleteRows') {
        structural = true;
        restoredDelete = direction === 'undo';
        const res =
          direction === 'undo'
            ? await applyRestoreRows(bucket, step.rows)
            : await applyDeleteRows(bucket, step.rows);
        appliedCount = res.appliedCount;
        skippedCount = res.skippedCount;
        errorMessage = res.errorMessage;
        conflictNotice = res.conflictNotice ?? null;
      } else if (step.kind === 'moveRows') {
        structural = true;
        const res = await applyMoveRows(bucket, step, direction);
        appliedCount = res.appliedCount;
        skippedCount = res.skippedCount;
        errorMessage = res.errorMessage;
        conflictNotice = res.conflictNotice ?? null;
      } else if (step.kind === 'moveBoardCard') {
        structural = true;
        const res = await applyMoveBoardCard(bucket, step, direction);
        appliedCount = res.appliedCount;
        skippedCount = res.skippedCount;
        errorMessage = res.errorMessage;
        conflictNotice = res.conflictNotice ?? null;
      } else if (
        step.kind === 'columnChange' ||
        step.kind === 'columnFormat' ||
        step.kind === 'columnDisplay' ||
        step.kind === 'columnCreate'
      ) {
        structural = true;
        const res = await applyColumnStep(step, direction);
        appliedCount = res.appliedCount;
        skippedCount = res.skippedCount;
        errorMessage = res.errorMessage;
        conflictNotice = res.conflictNotice ?? null;
        infoNotice = res.infoNotice ?? null;
        pushToOppositeStack = res.pushToOppositeStack ?? true;
        discardOnFailure = res.discardOnFailure ?? false;
        removedColumnIds = res.removedColumnIds ?? [];
        restoredColumnIds = res.restoredColumnIds ?? [];
      }

      if (appliedCount > 0) {
        if (pushToOppositeStack) targetStack.push(step);
        else releaseTableUndoStep(bucket.state, step);
      } else if (errorMessage && !discardOnFailure) {
        // 非冲突传输/不支持类错误保留在原栈，避免丢步。
        sourceStack.push(step);
      } else {
        releaseTableUndoStep(bucket.state, step);
      }

      let resolvedNotice: string | null = null;
      let resolvedNoticeIsError = true;
      if (skippedCount > 0) {
        resolvedNotice =
          conflictNotice ??
          formatGridMessage(
            getTranslate(),
            direction === 'undo' ? 'base.grid.undo.partialSkipped' : 'base.grid.redo.partialSkipped',
            { count: skippedCount }
          );
      } else if (errorMessage) {
        resolvedNotice = errorMessage;
      } else if (
        appliedCount > 0 &&
        direction === 'undo' &&
        step.kind === 'cellWrites' &&
        step.undoNoticeKey
      ) {
        resolvedNotice = formatGridMessage(getTranslate(), step.undoNoticeKey);
        resolvedNoticeIsError = false;
      } else if (appliedCount > 0 && infoNotice) {
        resolvedNotice = infoNotice;
        resolvedNoticeIsError = false;
      }
      bucket.notice.value = resolvedNotice;
      bucket.noticeIsError.value = resolvedNoticeIsError;

      if (appliedCount > 0 || structural) {
        options.onAfterApply?.({
          structural,
          restoredDelete,
          removedColumnIds,
          restoredColumnIds,
        });
      }

      return {
        performed: appliedCount > 0 || skippedCount > 0,
        appliedCount,
        skippedCount,
        notice: resolvedNotice,
      };
    } catch (error) {
      sourceStack.push(step);
      const msg =
        error instanceof Error
          ? resolveGridText(getTranslate(), error.message)
          : formatGridMessage(
              getTranslate(),
              direction === 'undo' ? 'base.grid.undo.unavailable' : 'base.grid.redo.unavailable'
            );
      bucket.notice.value = msg;
      bucket.noticeIsError.value = true;
      return { performed: false, appliedCount: 0, skippedCount: 0, notice: msg };
    } finally {
      bucket.busy.value = false;
      syncBucketFlags(bucket);
    }
  }

  async function undoLastColumnChange(): Promise<boolean> {
    const stack = bucketRef.value.state.undoStack;
    const top = stack[stack.length - 1];
    if (
      !top ||
      (top.kind !== 'columnChange' &&
        top.kind !== 'columnFormat' &&
        top.kind !== 'columnDisplay' &&
        top.kind !== 'columnCreate')
    ) {
      return false;
    }
    const res = await runDirection('undo');
    return res.appliedCount > 0;
  }

  return {
    toolbarState,
    notice,
    noticeIsError,
    clearNotice,
    deletePrompt,
    clearDeletePrompt,
    undoDeletePrompt: () => runDirection('undo'),
    getPendingColumnUndo,
    undoLastColumnChange,
    recordStep,
    undo: () => runDirection('undo'),
    redo: () => runDirection('redo'),
  };
}

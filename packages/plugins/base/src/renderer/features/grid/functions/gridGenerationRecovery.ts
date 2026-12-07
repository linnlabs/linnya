import type {
  BaseGenerationItem,
  BaseGenerationProgress,
  BaseRecoverableGenerationBatch,
} from '@plugin/base/shared';
import { formatGenerationMessage } from '../definitions/generationMessages';
import type { GridTranslateFn } from '../definitions/gridMessages';
import type { BaseGridColumn } from '../definitions/gridTypes';
import { computeGenerationBatchStats, type GenerationKind } from './gridGeneration';
import type { ActiveGenerationBatch } from '../definitions/generationTypes';

export interface LocalGenerationBatchEntry {
  readonly batch: ActiveGenerationBatch;
  readonly origin: 'local' | 'recoverable';
}

export interface MergedGenerationBatches {
  readonly byColumn: ReadonlyMap<string, ActiveGenerationBatch>;
  readonly banners: readonly ActiveGenerationBatch[];
}

export function buildActiveGenerationBatchRecord(params: {
  readonly batchId: string | null;
  readonly columnId: string;
  readonly columnLabel: string;
  readonly kind: GenerationKind;
  readonly isSample: boolean;
  readonly progress: BaseGenerationProgress;
  readonly notice?: string | null;
  readonly errorReason?: string | null;
  readonly errorMessage?: string | null;
  readonly modelMissingKind?: GenerationKind | null;
}): ActiveGenerationBatch {
  const stats = computeGenerationBatchStats(params.progress);
  const itemsByRowId = new Map<string, BaseGenerationItem>();
  for (const item of params.progress.items) itemsByRowId.set(item.id, item);
  return {
    batchId: params.batchId,
    columnId: params.columnId,
    columnLabel: params.columnLabel,
    kind: params.kind,
    isSample: params.isSample,
    progress: params.progress,
    stats,
    itemsByRowId,
    notice: params.notice ?? null,
    errorReason: params.errorReason ?? stats.firstFailureReason,
    errorMessage: params.errorMessage ?? stats.firstFailureMessage,
    modelMissingKind: params.modelMissingKind ?? stats.failedModelMissingKind,
  };
}

export function generationProgressSignature(progress: BaseGenerationProgress): string {
  const itemStates = progress.items
    .map(item =>
      item.state === 'failed'
        ? `${item.id}:f:${item.reason}`
        : item.state === 'skipped'
          ? `${item.id}:s:${item.reason}`
          : `${item.id}:${item.state}`
    )
    .join(',');
  return `${progress.state}|${progress.inFlightCount}|${itemStates}`;
}

export function buildRecoverableBatchRecord(params: {
  readonly batch: BaseRecoverableGenerationBatch;
  readonly allColumns: readonly BaseGridColumn[];
  readonly translate: GridTranslateFn;
}): ActiveGenerationBatch {
  const column = params.allColumns.find(col => col.id === params.batch.columnId);
  const columnLabel =
    column?.label ?? formatGenerationMessage(params.translate, 'base.grid.generation.promptUnknownColumn');
  return buildActiveGenerationBatchRecord({
    batchId: params.batch.batchId,
    columnId: params.batch.columnId,
    columnLabel,
    kind: params.batch.kind,
    isSample: params.batch.scope.kind === 'sample' && Boolean(column),
    progress: params.batch.progress,
  });
}

/**
 * 按 batchId 将本页发起的批次与外部传入的 recoverableGenerationBatches 合并为同一份状态：
 * - 同一 batchId 只保留一份，进度条、列头、列菜单与单元格状态共享同一视图；
 * - 本页非运行态的旧批次若同列已有更新的可恢复批次，由可恢复批次接管该列；
 * - 不同列的多个批次可同时保留在横幅列表中，互不挤掉。
 */
export function mergeGenerationBatches(params: {
  readonly localEntriesByColumn: ReadonlyMap<string, LocalGenerationBatchEntry>;
  readonly recoverableBatches: readonly BaseRecoverableGenerationBatch[];
  readonly dismissedRecoverableIds: ReadonlySet<string>;
  readonly focusedColumnId?: string | null;
  readonly allColumns: readonly BaseGridColumn[];
  readonly translate: GridTranslateFn;
}): MergedGenerationBatches {
  const visibleRecoverable = params.recoverableBatches.filter(
    batch => !params.dismissedRecoverableIds.has(batch.batchId)
  );
  const recoverableByBatchId = new Map<string, BaseRecoverableGenerationBatch>();
  const recoverableByColumn = new Map<string, BaseRecoverableGenerationBatch>();
  for (const rec of visibleRecoverable) {
    recoverableByBatchId.set(rec.batchId, rec);
    const existing = recoverableByColumn.get(rec.columnId);
    const recActive = rec.progress.state === 'running' || rec.progress.state === 'stopping';
    const existingActive =
      existing?.progress.state === 'running' || existing?.progress.state === 'stopping';
    if (!existing || recActive || !existingActive) {
      recoverableByColumn.set(rec.columnId, rec);
    }
  }

  const byColumn = new Map<string, ActiveGenerationBatch>();
  const banners: ActiveGenerationBatch[] = [];
  const seenBatchIds = new Set<string>();

  // 优先处理当前聚焦列，确保主操作条排在最前且同 batchId 严格只出现一条横幅。
  const orderedLocalEntries: [string, LocalGenerationBatchEntry][] = [];
  if (params.focusedColumnId) {
    const focused = params.localEntriesByColumn.get(params.focusedColumnId);
    if (focused) orderedLocalEntries.push([params.focusedColumnId, focused]);
  }
  for (const pair of params.localEntriesByColumn.entries()) {
    if (pair[0] !== params.focusedColumnId) orderedLocalEntries.push(pair);
  }

  for (const [columnId, entry] of orderedLocalEntries) {
    const local = entry.batch;
    const sameRecoverable = local.batchId ? recoverableByBatchId.get(local.batchId) : undefined;
    if (sameRecoverable && local.batchId) {
      byColumn.set(columnId, local);
      if (!seenBatchIds.has(local.batchId)) {
        seenBatchIds.add(local.batchId);
        banners.push(local);
      }
      continue;
    }

    // 本页已有旧的已结算横幅，而同列在后端存在其他可恢复批次时，交由后者展示以免出现双条。
    const newerOnColumn = recoverableByColumn.get(columnId);
    if (newerOnColumn && !local.stats.isRunning && newerOnColumn.batchId !== local.batchId) {
      continue;
    }

    byColumn.set(columnId, local);
    if (!local.batchId || !seenBatchIds.has(local.batchId)) {
      if (local.batchId) seenBatchIds.add(local.batchId);
      banners.push(local);
    }
  }

  for (const rec of visibleRecoverable) {
    if (seenBatchIds.has(rec.batchId)) continue;
    const record = buildRecoverableBatchRecord({
      batch: rec,
      allColumns: params.allColumns,
      translate: params.translate,
    });
    seenBatchIds.add(rec.batchId);
    banners.push(record);
    const existingCol = byColumn.get(rec.columnId);
    if (!existingCol || record.stats.isRunning || !existingCol.stats.isRunning) {
      byColumn.set(rec.columnId, record);
    }
  }

  return { byColumn, banners };
}

export interface RecoverableSignatureEntry {
  readonly columnId: string;
  readonly signature: string;
}

export interface ReconcileRecoverableResult {
  readonly nextLocal: ReadonlyMap<string, LocalGenerationBatchEntry>;
  readonly localChanged: boolean;
  readonly nextDismissed: ReadonlySet<string>;
  readonly dismissedChanged: boolean;
  readonly staleColumnIds: readonly string[];
  readonly nextSignatures: ReadonlyMap<string, RecoverableSignatureEntry>;
}

/**
 * 响应外部 recoverableGenerationBatches 变更：
 * - 找回批次从属性中消失时清理对应界面状态并触发该列过期刷新；
 * - 本页自行发起且已 100% 正常完成的批次保留完成提示条，直到用户主动关闭；
 * - 其他页签推进了已停止/待重试批次时让位给最新后端快照。
 */
export function reconcileLocalBatchesWithRecoverable(params: {
  readonly prevSignatures: ReadonlyMap<string, RecoverableSignatureEntry>;
  readonly nextRecoverable: readonly BaseRecoverableGenerationBatch[];
  readonly localEntriesByColumn: ReadonlyMap<string, LocalGenerationBatchEntry>;
  readonly dismissedRecoverableIds: ReadonlySet<string>;
}): ReconcileRecoverableResult {
  const nextById = new Map<string, BaseRecoverableGenerationBatch>();
  const nextSignatures = new Map<string, RecoverableSignatureEntry>();
  for (const batch of params.nextRecoverable) {
    nextById.set(batch.batchId, batch);
    nextSignatures.set(batch.batchId, {
      columnId: batch.columnId,
      signature: generationProgressSignature(batch.progress),
    });
  }

  const nextDismissed = new Set<string>();
  let dismissedChanged = false;
  for (const id of params.dismissedRecoverableIds) {
    if (nextById.has(id)) nextDismissed.add(id);
    else dismissedChanged = true;
  }

  const nextLocal = new Map(params.localEntriesByColumn);
  let localChanged = false;
  const staleColumnSet = new Set<string>();

  const findLocalColumnByBatchId = (batchId: string): string | null => {
    for (const [colId, entry] of nextLocal.entries()) {
      if (entry.batch.batchId === batchId) return colId;
    }
    return null;
  };

  for (const [batchId, prev] of params.prevSignatures.entries()) {
    const nextRec = nextById.get(batchId);
    const matchedColId = findLocalColumnByBatchId(batchId);
    const matchedEntry = matchedColId ? nextLocal.get(matchedColId) : undefined;

    if (!nextRec) {
      staleColumnSet.add(prev.columnId);
      if (matchedColId && matchedEntry) {
        const hasPendingLocalActions =
          matchedEntry.batch.stats.failedRowIds.length > 0 ||
          matchedEntry.batch.stats.notStartedRowIds.length > 0;
        if (
          matchedEntry.origin === 'recoverable' ||
          (!matchedEntry.batch.stats.isRunning && hasPendingLocalActions)
        ) {
          nextLocal.delete(matchedColId);
          localChanged = true;
        }
      }
      continue;
    }

    const nextSig = nextSignatures.get(batchId)?.signature;
    if (nextSig !== prev.signature && matchedColId && matchedEntry && !matchedEntry.batch.stats.isRunning) {
      nextLocal.delete(matchedColId);
      localChanged = true;
      if (nextRec.progress.state === 'stopped' || nextRec.progress.state === 'finished') {
        staleColumnSet.add(nextRec.columnId);
      }
    }
  }

  return {
    nextLocal,
    localChanged,
    nextDismissed,
    dismissedChanged,
    staleColumnIds: [...staleColumnSet],
    nextSignatures,
  };
}

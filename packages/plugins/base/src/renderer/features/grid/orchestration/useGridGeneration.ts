import { errorToString } from '@linnya/foundation';
import { useRepeatingTimer } from '@linnya/renderer-ui';
import type {
  BaseGenerationScope,
  BaseGenerationSettings,
  BaseWindowRow,
} from '@plugin/base/shared';
import { computed, onScopeDispose, ref, shallowRef, watch } from 'vue';
import { formatGenerationMessage } from '../definitions/generationMessages';
import type {
  ActiveGenerationBatch,
  ActiveGenerationDialog,
  GenerationColumnDraft,
  GenerationHeaderState,
  UseGridGenerationOptions,
} from '../definitions/generationTypes';
import type { BaseGridColumn } from '../definitions/gridTypes';
import {
  defaultSampleLimitForKind,
  detectModelMissingKind,
  resolveGenerationCellState,
  resolveGenerationCompletionNotice,
  type GenerationCellState,
  type GenerationKind,
} from '../functions/gridGeneration';
import {
  buildActiveGenerationBatchRecord,
  mergeGenerationBatches,
  reconcileLocalBatchesWithRecoverable,
  type LocalGenerationBatchEntry,
  type RecoverableSignatureEntry,
} from '../functions/gridGenerationRecovery';
import { useGridGenerationStale } from './useGridGenerationStale';

export type {
  ActiveGenerationBatch,
  ActiveGenerationDialog,
  GenerationHeaderState,
  UseGridGenerationOptions,
};

/**
 * AI 列交互编排：直接经 `source.generation` / `source.columnOperations` 驱动建列、试跑、铺开、
 * 单格重试/重新生成、停止与释放，并与外部找回批次按 batchId 合并；确认框由宿主负责。
 */
export function useGridGeneration(options: UseGridGenerationOptions) {
  const activeDialog = ref<ActiveGenerationDialog | null>(null);
  const localEntriesByColumn = shallowRef<ReadonlyMap<string, LocalGenerationBatchEntry>>(new Map());
  const dismissedRecoverableIds = shallowRef<ReadonlySet<string>>(new Set());
  const focusedBannerColumnId = shallowRef<string | null>(null);
  const notice = shallowRef<readonly string[]>([]);
  let prevRecoverableSignatures: ReadonlyMap<string, RecoverableSignatureEntry> = new Map();

  const mergedBatches = computed(() =>
    mergeGenerationBatches({
      localEntriesByColumn: localEntriesByColumn.value,
      recoverableBatches: options.recoverableBatches?.value ?? [],
      dismissedRecoverableIds: dismissedRecoverableIds.value,
      focusedColumnId: focusedBannerColumnId.value,
      allColumns: options.allColumns.value,
      translate: options.translate.value,
    })
  );
  const batchesByColumn = computed(() => mergedBatches.value.byColumn);
  const bannerBatches = computed(() => mergedBatches.value.banners);

  const staleTracker = useGridGenerationStale({
    table: options.table,
    allColumns: options.allColumns,
    isRowInRunningBatch: (columnId, rowId) => {
      const batch = batchesByColumn.value.get(columnId);
      if (!batch?.stats.isRunning) return false;
      const item = batch.itemsByRowId.get(rowId);
      // 仅屏蔽仍在途或排队中的行，避免停止期间外部修改 not_started 行被误跳过过期刷新。
      return Boolean(item && (item.state === 'running' || item.state === 'queued'));
    },
  });
  const {
    staleByColumn,
    notifyCellWriteConfirmed,
    refreshStaleForColumn,
    refreshAllStaleColumns,
    getRowStaleInfo,
    getColumnStaleCount,
  } = staleTracker;

  watch(
    () => options.recoverableBatches?.value ?? [],
    nextRecoverable => {
      const reconciled = reconcileLocalBatchesWithRecoverable({
        prevSignatures: prevRecoverableSignatures,
        nextRecoverable,
        localEntriesByColumn: localEntriesByColumn.value,
        dismissedRecoverableIds: dismissedRecoverableIds.value,
      });
      prevRecoverableSignatures = reconciled.nextSignatures;
      if (reconciled.localChanged) localEntriesByColumn.value = reconciled.nextLocal;
      if (reconciled.dismissedChanged) dismissedRecoverableIds.value = reconciled.nextDismissed;
      for (const colId of reconciled.staleColumnIds) void refreshStaleForColumn(colId);
    },
    { immediate: true }
  );

  const hasGenerationPort = computed(() => Boolean(options.table.value.source.generation));
  const canCreateAiColumn = computed(() =>
    Boolean(options.table.value.source.generation && options.table.value.source.columnOperations)
  );

  // 仅对本页主动驱动（发起/操作过）的运行中批次启用本地轮询，避免对被动找回快照重复轮询。
  const hasRunningLocalBatch = computed(() => {
    for (const entry of localEntriesByColumn.value.values()) {
      if (entry.batch.stats.isRunning && entry.batch.batchId) return true;
    }
    return false;
  });

  const activeBannerBatch = computed<ActiveGenerationBatch | null>(() => {
    const map = batchesByColumn.value;
    if (map.size === 0) return bannerBatches.value[bannerBatches.value.length - 1] ?? null;
    if (focusedBannerColumnId.value) {
      const hit = map.get(focusedBannerColumnId.value);
      if (hit) return hit;
    }
    for (const batch of bannerBatches.value) {
      if (batch.stats.isRunning) return batch;
    }
    return bannerBatches.value[bannerBatches.value.length - 1] ?? null;
  });

  function setBatch(
    columnId: string,
    batch: ActiveGenerationBatch | null,
    origin: 'local' | 'recoverable' = 'local'
  ): void {
    const next = new Map(localEntriesByColumn.value);
    if (batch) {
      next.set(columnId, { batch, origin });
      focusedBannerColumnId.value = columnId;
    } else {
      next.delete(columnId);
      if (focusedBannerColumnId.value === columnId) {
        focusedBannerColumnId.value = null;
      }
    }
    localEntriesByColumn.value = next;
  }

  const buildBatchRecord = buildActiveGenerationBatchRecord;

  function enqueueNotice(text: string): void {
    notice.value = [...notice.value, text];
  }

  function clearNotice(): void {
    notice.value = [];
  }

  function markRecoverableDismissed(batchId: string): void {
    if (dismissedRecoverableIds.value.has(batchId)) return;
    // 释放后后端找回的旧快照仍可能晚到，先记下 id 让合并始终过滤掉同一批。
    const next = new Set(dismissedRecoverableIds.value);
    next.add(batchId);
    dismissedRecoverableIds.value = next;
  }

  async function releaseBackendBatch(batch: ActiveGenerationBatch): Promise<void> {
    const gen = options.table.value.source.generation;
    if (!gen || !batch.batchId || batch.stats.isRunning) return;
    try {
      await gen.release(options.table.value.containerId, batch.batchId);
    } catch {
      // 已释放或批次不存在时直接收起横幅。
    }
  }

  /**
   * 本页发起或操作过的本地批次统一从这里收口；被动看到的找回批次不写入本地表。
   * 无需用户处理的结束批次直接释放后端句柄并交出一条通知，其余情况保留横条。
   */
  function settleLocalBatch(
    columnId: string,
    batch: ActiveGenerationBatch,
    origin: 'local' | 'recoverable',
    refreshStaleOnEnd: boolean
  ): void {
    if (refreshStaleOnEnd && !batch.stats.isRunning) {
      void refreshStaleForColumn(columnId);
    }
    const completionText = resolveGenerationCompletionNotice(batch, options.translate.value);
    if (completionText === null) {
      setBatch(columnId, batch, origin);
      return;
    }
    enqueueNotice(completionText);
    if (batch.batchId) markRecoverableDismissed(batch.batchId);
    setBatch(columnId, null);
    void releaseBackendBatch(batch);
  }

  const pollingColumns = new Set<string>();
  const stoppingColumns = new Set<string>();

  async function pollOneBatch(
    batch: ActiveGenerationBatch,
    force = false,
    origin: 'local' | 'recoverable' = localEntriesByColumn.value.get(batch.columnId)?.origin ?? 'local'
  ): Promise<void> {
    const gen = options.table.value.source.generation;
    if (!gen || !batch.batchId) return;
    if (!force && pollingColumns.has(batch.columnId)) return;
    pollingColumns.add(batch.columnId);
    try {
      const progress = await gen.progress(options.table.value.containerId, batch.batchId);
      const latest = batchesByColumn.value.get(batch.columnId);
      if (!latest || latest.batchId !== batch.batchId) return;
      const updated = buildBatchRecord({
        batchId: batch.batchId,
        columnId: batch.columnId,
        columnLabel: batch.columnLabel,
        kind: batch.kind,
        isSample: batch.isSample,
        progress,
      });
      settleLocalBatch(batch.columnId, updated, origin, true);
    } catch (error) {
      const latest = batchesByColumn.value.get(batch.columnId);
      if (!latest || latest.batchId !== batch.batchId) return;
      const reason = errorToString(error);
      setBatch(
        batch.columnId,
        {
          ...latest,
          errorReason: reason,
          modelMissingKind: detectModelMissingKind(reason),
        },
        origin
      );
    } finally {
      pollingColumns.delete(batch.columnId);
    }
  }

  const poller = useRepeatingTimer();

  function pollRunningBatches(): void {
    for (const entry of localEntriesByColumn.value.values()) {
      if (entry.batch.stats.isRunning && entry.batch.batchId) {
        void pollOneBatch(entry.batch, false, entry.origin);
      }
    }
  }

  watch(
    hasRunningLocalBatch,
    running => {
      if (running) poller.start(pollRunningBatches, 240);
      else poller.stop();
    },
    { immediate: true }
  );

  function openCreateDialog(sourceColumn: BaseGridColumn, initialKind: GenerationKind): void {
    activeDialog.value = {
      mode: 'create',
      sourceColumn,
      initialKind,
      busy: false,
      errorReason: null,
      modelMissingKind: null,
    };
  }

  function openRunDialog(column: BaseGridColumn): void {
    if (!column.generation) return;
    void refreshStaleForColumn(column.id);
    activeDialog.value = {
      mode: 'run',
      column,
      busy: false,
      errorReason: null,
      modelMissingKind: null,
    };
  }

  function openConfigureDialog(column: BaseGridColumn): void {
    if (!column.generation) return;
    activeDialog.value = {
      mode: 'configure',
      column,
      busy: false,
      errorReason: null,
      modelMissingKind: null,
    };
  }

  function closeDialog(): void {
    activeDialog.value = null;
  }

  function findColumn(columnId: string): BaseGridColumn | undefined {
    return options.allColumns.value.find(c => c.id === columnId);
  }

  async function submitScope(params: {
    readonly columnId: string;
    readonly columnLabel: string;
    readonly kind: GenerationKind;
    readonly scope: BaseGenerationScope;
  }): Promise<boolean> {
    const gen = options.table.value.source.generation;
    if (!gen) return false;
    const isSample = params.scope.kind === 'sample';
    try {
      const started = await gen.submit({
        containerId: options.table.value.containerId,
        columnId: params.columnId,
        ...(options.table.value.source.layoutTarget?.viewId
          ? { viewId: options.table.value.source.layoutTarget.viewId }
          : {}),
        scope: params.scope,
      });

      if (started.status === 'started') {
        const progress = await gen.progress(options.table.value.containerId, started.batchId);
        const record = buildBatchRecord({
          batchId: started.batchId,
          columnId: params.columnId,
          columnLabel: params.columnLabel,
          kind: params.kind,
          isSample,
          progress,
        });
        settleLocalBatch(params.columnId, record, 'local', true);
        return true;
      }

      if (started.status === 'nothing_to_generate') {
        settleLocalBatch(
          params.columnId,
          buildBatchRecord({
            batchId: null,
            columnId: params.columnId,
            columnLabel: params.columnLabel,
            kind: params.kind,
            isSample,
            progress: { state: 'finished', inFlightCount: 0, items: started.items },
            notice: formatGenerationMessage(
              options.translate.value,
              'base.grid.generation.barNothingToGenerate',
              { column: params.columnLabel, skipped: started.items.length }
            ),
          }),
          'local',
          false
        );
        return true;
      }

      if (started.status === 'cancelled') {
        return false;
      }

      setBatch(
        params.columnId,
        buildBatchRecord({
          batchId: null,
          columnId: params.columnId,
          columnLabel: params.columnLabel,
          kind: params.kind,
          isSample,
          progress: { state: 'stopped', inFlightCount: 0, items: [] },
          errorReason: started.status,
        })
      );
      return false;
    } catch (error) {
      const reason = errorToString(error);
      const missingKind = detectModelMissingKind(reason);
      setBatch(
        params.columnId,
        buildBatchRecord({
          batchId: null,
          columnId: params.columnId,
          columnLabel: params.columnLabel,
          kind: params.kind,
          isSample,
          progress: { state: 'stopped', inFlightCount: 0, items: [] },
          errorReason: reason,
          modelMissingKind: missingKind,
        })
      );
      if (activeDialog.value) {
        activeDialog.value = {
          ...activeDialog.value,
          busy: false,
          errorReason: reason,
          modelMissingKind: missingKind,
        };
      }
      return false;
    }
  }

  async function submitCreateAndSample(params: GenerationColumnDraft): Promise<boolean> {
    const colOps = options.table.value.source.columnOperations;
    const gen = options.table.value.source.generation;
    const dlg = activeDialog.value;
    // 提交前会等名称换好，连点的两次可能同时等到，只能建一列。
    if (!colOps || !gen || dlg?.mode !== 'create' || dlg.busy) return false;

    activeDialog.value = { ...dlg, busy: true, errorReason: null, modelMissingKind: null };
    try {
      const receipt = await colOps.apply({
        kind: 'create',
        containerId: options.table.value.containerId,
        viewId: options.table.value.source.layoutTarget?.viewId ?? null,
        expectedLayoutRevision: options.table.value.source.layoutTarget?.expectedLayoutRevision ?? 0,
        type: params.type,
        name: params.name.trim(),
        generation: params.settings,
      });
      if (!receipt.ok) {
        activeDialog.value = {
          ...dlg,
          busy: false,
          errorReason: receipt.code === 'similar_name' ? receipt.code : receipt.message,
          modelMissingKind: detectModelMissingKind(receipt.code),
        };
        return false;
      }
      const createdCol: BaseGridColumn = {
        id: receipt.result.columnId,
        label: params.name.trim(),
        type: params.type,
        width: params.settings.kind === 'image' ? 148 : 200,
        generation: { revision: 1, settings: params.settings },
      };
      options.onColumnCreated?.(createdCol);
      // 建列是异步写回，已脱离原点击手势；停留在“试跑”步骤等待用户二次点击，满足宿主用户手势确认要求。
      activeDialog.value = {
        mode: 'createdSample',
        column: createdCol,
        initialSampleLimit: params.sampleLimit,
        busy: false,
        errorReason: null,
        modelMissingKind: null,
      };
      return true;
    } catch (error) {
      const reason = errorToString(error);
      activeDialog.value = {
        ...dlg,
        busy: false,
        errorReason: reason,
        modelMissingKind: detectModelMissingKind(reason),
      };
      return false;
    }
  }

  async function submitRollout(columnId: string, scope: BaseGenerationScope): Promise<boolean> {
    const dlg = activeDialog.value;
    const col =
      findColumn(columnId) ??
      (dlg?.mode === 'createdSample' && dlg.column.id === columnId ? dlg.column : undefined);
    if (!col?.generation) return false;
    if (dlg?.mode === 'run' || dlg?.mode === 'createdSample') {
      activeDialog.value = { ...dlg, busy: true, errorReason: null, modelMissingKind: null };
    }
    const ok = await submitScope({
      columnId: col.id,
      columnLabel: col.label,
      kind: col.generation.settings.kind,
      scope,
    });
    const cur = activeDialog.value;
    const isSameDialog =
      cur &&
      dlg &&
      cur.mode === dlg.mode &&
      (cur.mode === 'run' || cur.mode === 'createdSample') &&
      cur.column.id === col.id;
    if (ok && isSameDialog) {
      activeDialog.value = null;
    } else if (!ok && isSameDialog && cur.busy) {
      activeDialog.value = { ...cur, busy: false };
    }
    return ok;
  }

  async function saveColumnSettings(
    columnId: string,
    settings: BaseGenerationSettings
  ): Promise<boolean> {
    const gen = options.table.value.source.generation;
    const dlg = activeDialog.value;
    if (!gen || dlg?.mode !== 'configure') return false;
    activeDialog.value = { ...dlg, busy: true, errorReason: null, modelMissingKind: null };
    try {
      await gen.configure({
        containerId: options.table.value.containerId,
        columnId,
        expectedLayoutRevision: options.table.value.source.layoutTarget?.expectedLayoutRevision ?? 0,
        settings,
      });
      activeDialog.value = null;
      void refreshStaleForColumn(columnId);
      return true;
    } catch (error) {
      const reason = errorToString(error);
      activeDialog.value = {
        ...dlg,
        busy: false,
        errorReason: reason,
        modelMissingKind: detectModelMissingKind(reason),
      };
      return false;
    }
  }

  async function regenerateCell(columnId: string, rowId: string): Promise<boolean> {
    const col = findColumn(columnId);
    if (!col?.generation) return false;
    return await submitScope({
      columnId: col.id,
      columnLabel: col.label,
      kind: col.generation.settings.kind,
      scope: { kind: 'regenerateCell', rowId },
    });
  }

  async function restartBatch(
    columnId: string,
    action: 'resume' | 'retry',
    specificRowIds?: readonly string[]
  ): Promise<boolean> {
    const gen = options.table.value.source.generation;
    const batch = batchesByColumn.value.get(columnId);
    if (!gen || !batch?.batchId || batch.stats.isRunning) return false;
    const targetIds = specificRowIds ?? batch.stats.failedRowIds;
    if (action === 'resume' ? !batch.stats.notStartedRowIds.length : !targetIds.length)
      return false;
    const origin = localEntriesByColumn.value.get(columnId)?.origin ?? 'recoverable';
    try {
      const containerId = options.table.value.containerId;
      const started =
        action === 'resume'
          ? await gen.resume(containerId, batch.batchId)
          : await gen.retry(containerId, batch.batchId, targetIds);
      if (started.status === 'started') {
        const progress = await gen.progress(options.table.value.containerId, started.batchId);
        const record = buildBatchRecord({
          batchId: started.batchId,
          columnId: batch.columnId,
          columnLabel: batch.columnLabel,
          kind: batch.kind,
          isSample: batch.isSample,
          progress,
        });
        settleLocalBatch(columnId, record, origin, true);
        return true;
      }
      if (started.status === 'invalid_request' || started.status === 'user_interface_required') {
        setBatch(columnId, { ...batch, errorReason: started.status }, origin);
      }
      return false;
    } catch (error) {
      const reason = errorToString(error);
      setBatch(
        columnId,
        {
          ...batch,
          errorReason: reason,
          modelMissingKind: detectModelMissingKind(reason),
        },
        origin
      );
      return false;
    }
  }

  function retryFailed(columnId: string, rowIds?: readonly string[]) {
    return restartBatch(columnId, 'retry', rowIds);
  }

  function continueRemaining(columnId: string) {
    return restartBatch(columnId, 'resume');
  }

  async function stopBatch(columnId: string): Promise<void> {
    const gen = options.table.value.source.generation;
    const batch = batchesByColumn.value.get(columnId);
    if (!gen || !batch?.batchId || batch.progress.state !== 'running' || stoppingColumns.has(columnId)) {
      return;
    }
    const origin = localEntriesByColumn.value.get(columnId)?.origin ?? 'recoverable';
    stoppingColumns.add(columnId);
    try {
      await gen.stop(options.table.value.containerId, batch.batchId);
      await pollOneBatch(batch, true, origin);
    } finally {
      stoppingColumns.delete(columnId);
    }
  }

  async function dismissBatch(columnId: string): Promise<void> {
    const batch = batchesByColumn.value.get(columnId);
    if (!batch) return;
    await releaseBackendBatch(batch);
    if (batch.batchId) markRecoverableDismissed(batch.batchId);
    setBatch(columnId, null);
  }

  function getColumnHeaderState(column: BaseGridColumn): GenerationHeaderState | null {
    if (!column.generation) return null;
    const batch = batchesByColumn.value.get(column.id);
    const staleCount = staleByColumn.value.get(column.id)?.size ?? 0;
    return {
      isAiColumn: true,
      isRunning: batch?.stats.isRunning ?? false,
      isStopping: batch?.stats.isStopping ?? false,
      inFlightCount: batch?.stats.inFlightCount ?? 0,
      completed: batch?.stats.completed ?? 0,
      total: batch?.stats.total ?? 0,
      failedCount: batch?.stats.failedRowIds.length ?? 0,
      staleCount,
    };
  }

  function getCellState(column: BaseGridColumn, row: BaseWindowRow | undefined): GenerationCellState {
    if (!column.generation || !row) return { kind: 'idle' };
    const batch = batchesByColumn.value.get(column.id);
    const staleInfo = getRowStaleInfo(column.id, row.rowId);
    return resolveGenerationCellState({
      column,
      row,
      batchItem: batch?.itemsByRowId.get(row.rowId),
      staleInfo,
    });
  }

  function getColumnBatch(columnId: string): ActiveGenerationBatch | null {
    return batchesByColumn.value.get(columnId) ?? null;
  }

  onScopeDispose(() => {
    poller.stop();
  });

  return {
    hasGenerationPort,
    canCreateAiColumn,
    activeDialog,
    notice,
    clearNotice,
    activeBannerBatch,
    bannerBatches,
    batchesByColumn,
    staleByColumn,
    openCreateDialog,
    openRunDialog,
    openConfigureDialog,
    closeDialog,
    submitCreateAndSample,
    submitRollout,
    saveColumnSettings,
    regenerateCell,
    retryFailed,
    continueRemaining,
    stopBatch,
    dismissBatch,
    notifyCellWriteConfirmed,
    refreshStaleForColumn,
    refreshAllStaleColumns,
    getColumnHeaderState,
    getCellState,
    getColumnBatch,
    getColumnStaleCount,
    defaultSampleLimitForKind,
  };
}

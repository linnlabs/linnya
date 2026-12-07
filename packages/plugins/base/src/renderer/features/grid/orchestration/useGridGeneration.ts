import { errorToString } from '@linnya/foundation';
import { useRepeatingTimer } from '@linnya/renderer-ui';
import type {
  BaseGenerationItem,
  BaseGenerationProgress,
  BaseGenerationScope,
  BaseGenerationSettings,
  BaseWindowRow,
} from '@plugin/base/shared';
import { computed, onScopeDispose, ref, shallowRef, watch, type ComputedRef } from 'vue';
import { formatGenerationMessage } from '../definitions/generationMessages';
import type { GridTranslateFn } from '../definitions/gridMessages';
import type { BaseGridColumn, BaseGridTableSource } from '../definitions/gridTypes';
import {
  computeGenerationBatchStats,
  defaultSampleLimitForKind,
  detectModelMissingKind,
  resolveGenerationCellState,
  type GenerationBatchStats,
  type GenerationCellState,
  type GenerationKind,
} from '../functions/gridGeneration';
import { useGridGenerationStale } from './useGridGenerationStale';

export interface ActiveGenerationBatch {
  readonly batchId: string | null;
  readonly columnId: string;
  readonly columnLabel: string;
  readonly kind: GenerationKind;
  readonly isSample: boolean;
  readonly progress: BaseGenerationProgress;
  readonly stats: GenerationBatchStats;
  readonly itemsByRowId: ReadonlyMap<string, BaseGenerationItem>;
  readonly notice: string | null;
  readonly errorReason: string | null;
  readonly errorMessage: string | null;
  readonly modelMissingKind: GenerationKind | null;
}

export interface GenerationHeaderState {
  readonly isAiColumn: boolean;
  readonly isRunning: boolean;
  readonly isStopping: boolean;
  readonly inFlightCount: number;
  readonly completed: number;
  readonly total: number;
  readonly failedCount: number;
  readonly staleCount: number;
}

export type ActiveGenerationDialog =
  | {
      readonly mode: 'create';
      readonly sourceColumn: BaseGridColumn;
      readonly initialKind: GenerationKind;
      readonly busy: boolean;
      readonly errorReason: string | null;
      readonly modelMissingKind: GenerationKind | null;
    }
  | {
      readonly mode: 'createdSample';
      readonly column: BaseGridColumn;
      readonly initialSampleLimit: number;
      readonly busy: boolean;
      readonly errorReason: string | null;
      readonly modelMissingKind: GenerationKind | null;
    }
  | {
      readonly mode: 'run';
      readonly column: BaseGridColumn;
      readonly busy: boolean;
      readonly errorReason: string | null;
      readonly modelMissingKind: GenerationKind | null;
    }
  | {
      readonly mode: 'configure';
      readonly column: BaseGridColumn;
      readonly busy: boolean;
      readonly errorReason: string | null;
      readonly modelMissingKind: GenerationKind | null;
    };

export interface UseGridGenerationOptions {
  readonly table: ComputedRef<BaseGridTableSource>;
  readonly allColumns: ComputedRef<readonly BaseGridColumn[]>;
  readonly totalRowCount: ComputedRef<number>;
  readonly selectedRowIds: ComputedRef<readonly string[]>;
  readonly translate: ComputedRef<GridTranslateFn>;
  readonly onColumnCreated?: (column: BaseGridColumn) => void;
}

/**
 * AI 列交互编排：直接经 `source.generation` / `source.columnOperations` 驱动建列、试跑、铺开、
 * 单格重试/重新生成、停止与释放；确认框由宿主负责，前端不另弹窗确认。
 */
export function useGridGeneration(options: UseGridGenerationOptions) {
  const activeDialog = ref<ActiveGenerationDialog | null>(null);
  const batchesByColumn = shallowRef<ReadonlyMap<string, ActiveGenerationBatch>>(new Map());
  const focusedBannerColumnId = shallowRef<string | null>(null);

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

  const hasGenerationPort = computed(() => Boolean(options.table.value.source.generation));
  const canCreateAiColumn = computed(() =>
    Boolean(options.table.value.source.generation && options.table.value.source.columnOperations)
  );

  const hasRunningBatch = computed(() => {
    for (const batch of batchesByColumn.value.values()) {
      if (batch.stats.isRunning && batch.batchId) return true;
    }
    return false;
  });

  const activeBannerBatch = computed<ActiveGenerationBatch | null>(() => {
    const map = batchesByColumn.value;
    if (map.size === 0) return null;
    if (focusedBannerColumnId.value) {
      const hit = map.get(focusedBannerColumnId.value);
      if (hit) return hit;
    }
    for (const batch of map.values()) {
      if (batch.stats.isRunning) return batch;
    }
    const all = [...map.values()];
    return all[all.length - 1] ?? null;
  });

  function setBatch(columnId: string, batch: ActiveGenerationBatch | null): void {
    const next = new Map(batchesByColumn.value);
    if (batch) {
      next.set(columnId, batch);
      focusedBannerColumnId.value = columnId;
    } else {
      next.delete(columnId);
      if (focusedBannerColumnId.value === columnId) {
        focusedBannerColumnId.value = null;
      }
    }
    batchesByColumn.value = next;
  }

  function buildBatchRecord(params: {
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

  const pollingColumns = new Set<string>();
  const stoppingColumns = new Set<string>();

  async function pollOneBatch(batch: ActiveGenerationBatch, force = false): Promise<void> {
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
      setBatch(batch.columnId, updated);
      if (!updated.stats.isRunning) {
        void refreshStaleForColumn(batch.columnId);
      }
    } catch (error) {
      const latest = batchesByColumn.value.get(batch.columnId);
      if (!latest || latest.batchId !== batch.batchId) return;
      const reason = errorToString(error);
      setBatch(batch.columnId, {
        ...latest,
        errorReason: reason,
        modelMissingKind: detectModelMissingKind(reason),
      });
    } finally {
      pollingColumns.delete(batch.columnId);
    }
  }

  const poller = useRepeatingTimer();

  function pollRunningBatches(): void {
    for (const batch of batchesByColumn.value.values()) {
      if (batch.stats.isRunning && batch.batchId) {
        void pollOneBatch(batch);
      }
    }
  }

  watch(
    hasRunningBatch,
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
        setBatch(params.columnId, record);
        if (!record.stats.isRunning) void refreshStaleForColumn(params.columnId);
        return true;
      }

      if (started.status === 'nothing_to_generate') {
        setBatch(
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
          })
        );
        return true;
      }

      if (started.status === 'cancelled') {
        setBatch(
          params.columnId,
          buildBatchRecord({
            batchId: null,
            columnId: params.columnId,
            columnLabel: params.columnLabel,
            kind: params.kind,
            isSample,
            progress: { state: 'stopped', inFlightCount: 0, items: [] },
            notice: formatGenerationMessage(
              options.translate.value,
              'base.grid.generation.barCancelled'
            ),
          })
        );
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

  async function submitCreateAndSample(params: {
    readonly name: string;
    readonly settings: BaseGenerationSettings;
    readonly sampleLimit: number;
  }): Promise<boolean> {
    const colOps = options.table.value.source.columnOperations;
    const gen = options.table.value.source.generation;
    const dlg = activeDialog.value;
    if (!colOps || !gen || dlg?.mode !== 'create') return false;

    activeDialog.value = { ...dlg, busy: true, errorReason: null, modelMissingKind: null };
    try {
      const receipt = await colOps.apply({
        kind: 'create',
        containerId: options.table.value.containerId,
        viewId: options.table.value.source.layoutTarget?.viewId ?? null,
        expectedLayoutRevision: options.table.value.source.layoutTarget?.expectedLayoutRevision ?? 0,
        type: params.settings.kind,
        name: params.name.trim(),
        generation: params.settings,
      });
      if (!receipt.ok) {
        activeDialog.value = {
          ...dlg,
          busy: false,
          errorReason: receipt.message,
          modelMissingKind: detectModelMissingKind(receipt.code),
        };
        return false;
      }
      const createdCol: BaseGridColumn = {
        id: receipt.result.columnId,
        label: params.name.trim(),
        type: params.settings.kind,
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
        setBatch(columnId, record);
        if (!record.stats.isRunning) void refreshStaleForColumn(columnId);
        return true;
      }
      return false;
    } catch (error) {
      const reason = errorToString(error);
      setBatch(columnId, {
        ...batch,
        errorReason: reason,
        modelMissingKind: detectModelMissingKind(reason),
      });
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
    stoppingColumns.add(columnId);
    try {
      await gen.stop(options.table.value.containerId, batch.batchId);
      await pollOneBatch(batch, true);
    } finally {
      stoppingColumns.delete(columnId);
    }
  }

  async function dismissBatch(columnId: string): Promise<void> {
    const gen = options.table.value.source.generation;
    const batch = batchesByColumn.value.get(columnId);
    if (!batch) return;
    if (gen && batch.batchId && !batch.stats.isRunning) {
      try {
        await gen.release(options.table.value.containerId, batch.batchId);
      } catch {
        // 已释放或批次不存在时直接收起横幅。
      }
    }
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
    activeBannerBatch,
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

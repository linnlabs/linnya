import { recordTitleColumn } from '../../../../shared/features/baseDocument/recordTitle';
import { useBaseRowSubscription } from '../../rowWindowTransport/useBaseRowSubscription';
import { useFrameBatch } from '@linnya/renderer-ui';
import { buildViewRowQuery } from '../../rowWindowTransport/buildViewRowQuery';
import { errorToString } from '@linnya/foundation';
import type { BaseRowChange, BaseWindowRow } from '@plugin/base/shared';
import { computed, onScopeDispose, shallowRef, watch, type ComputedRef } from 'vue';
import { RowWindowCache, type BaseGridColumn, type BaseGridTableSource } from '../../grid';
import {
  listGalleryImageColumns,
  resolveGalleryCardColumns,
  resolveGalleryCoverColumn,
} from '../functions/galleryModel';

export interface UseGalleryRuntimeOptions {
  readonly table: ComputedRef<BaseGridTableSource>;
  readonly columns: ComputedRef<readonly BaseGridColumn[]>;
  readonly coverColumnId: ComputedRef<string | null | undefined>;
  readonly cardColumnIds: ComputedRef<readonly string[] | undefined>;
  readonly titleColumnId?: ComputedRef<string | null | undefined>;
  readonly prefetchEnabled: ComputedRef<boolean>;
}

export interface GalleryViewportDemand {
  readonly visibleFirst: number;
  readonly visibleLast: number;
  readonly renderFirst: number;
  readonly renderLast: number;
}

/**
 * 画廊视图运行态：经共用合同 `source.count` + 分块 `RowWindowCache` 按可见窗口懒加载记录，
 * 支持十万级记录只加载当前视口附近的数据块，并在底层表变更时自动刷新。
 */
export function useGalleryRuntime(options: UseGalleryRuntimeOptions) {
  const totalRows = shallowRef(0);
  const revision = shallowRef(0);
  const reloadToken = shallowRef(0);
  const loading = shallowRef(false);
  const errorMessage = shallowRef<string | null>(null);
  const coverStatsFilled = shallowRef<number | null>(null);

  let loadGeneration = 0;
  let coverStatsGeneration = 0;
  let lastDemand: GalleryViewportDemand | null = null;

  const cache = new RowWindowCache({
    prefetchEnabled: options.prefetchEnabled.value,
    onUpdate: () => {
      revision.value += 1;
    },
  });

  const imageColumns = computed(() => listGalleryImageColumns(options.columns.value));
  const activeCoverColumn = computed(() =>
    resolveGalleryCoverColumn(options.columns.value, options.coverColumnId.value)
  );
  const titleColumn = computed(() => {
    const requested = options.titleColumnId?.value;
    if (requested !== undefined) {
      return requested === null
        ? null
        : (options.columns.value.find(column => column.id === requested) ?? null);
    }
    return recordTitleColumn(options.columns.value);
  });
  const cardColumns = computed(() =>
    resolveGalleryCardColumns(
      options.columns.value,
      activeCoverColumn.value?.id ?? null,
      options.cardColumnIds.value,
      titleColumn.value?.id ?? null
    )
  );

  const requestedColumnIds = computed<readonly string[]>(() => {
    const ids = new Set<string>();
    if (titleColumn.value) ids.add(titleColumn.value.id);
    if (activeCoverColumn.value) ids.add(activeCoverColumn.value.id);
    for (const col of cardColumns.value) ids.add(col.id);
    return [...ids];
  });

  const rowQuery = computed(() => buildViewRowQuery(options.table.value));

  function syncViewport(demand: GalleryViewportDemand): void {
    lastDemand = demand;
    const total = totalRows.value;
    const colIds = requestedColumnIds.value;
    if (total <= 0 || colIds.length === 0 || demand.renderLast < demand.renderFirst) return;
    cache.syncViewport({
      totalRows: total,
      visibleFirst: Math.max(0, Math.min(demand.visibleFirst, total - 1)),
      visibleLast: Math.max(0, Math.min(demand.visibleLast, total - 1)),
      renderFirst: Math.max(0, Math.min(demand.renderFirst, total - 1)),
      renderLast: Math.max(0, Math.min(demand.renderLast, total - 1)),
      columnIds: colIds,
    });
  }

  function resyncLastDemand(): void {
    if (lastDemand) {
      syncViewport(lastDemand);
    }
  }

  function getRow(index: number): BaseWindowRow | undefined {
    void revision.value;
    return cache.getRow(index);
  }

  function isRangeLoaded(first: number, last: number): boolean {
    const total = totalRows.value;
    if (total <= 0 || last < first) return true;
    const clampedLast = Math.min(last, total - 1);
    const clampedFirst = Math.max(0, Math.min(first, clampedLast));
    return cache.isRangeLoaded(clampedFirst, clampedLast, requestedColumnIds.value);
  }

  async function refreshCoverStats(): Promise<void> {
    const coverCol = activeCoverColumn.value;
    const statsFn = options.table.value.source.statistics;
    const myGen = ++coverStatsGeneration;
    if (!coverCol || !statsFn) {
      coverStatsFilled.value = null;
      return;
    }
    try {
      const result = await statsFn(rowQuery.value);
      if (myGen !== coverStatsGeneration) return;
      coverStatsFilled.value = result.columns[coverCol.id]?.filled ?? 0;
    } catch {
      if (myGen !== coverStatsGeneration) return;
      coverStatsFilled.value = null;
    }
  }

  async function reloadGallery(): Promise<void> {
    const myGen = ++loadGeneration;
    reloadToken.value += 1;
    const query = rowQuery.value;
    cache.resetQuery(options.table.value.source, query);
    loading.value = true;
    errorMessage.value = null;
    void refreshCoverStats();
    try {
      const count = await options.table.value.source.count(query);
      if (myGen !== loadGeneration) return;
      totalRows.value = count;
      revision.value += 1;
      resyncLastDemand();
    } catch (error) {
      if (myGen !== loadGeneration) return;
      errorMessage.value = errorToString(error);
    } finally {
      if (myGen === loadGeneration) loading.value = false;
    }
  }

  const reloadFrame = useFrameBatch(() => { void reloadGallery(); });

  function handleRowChange(change: BaseRowChange): void {
    if (change.containerId !== options.table.value.containerId) return;
    reloadFrame.request();
  }

  useBaseRowSubscription(options.table, handleRowChange);

  watch(
    [
      () => options.table.value.source,
      () => options.table.value.containerId,
      () => options.table.value.filter,
      () => options.table.value.sorts,
    ],
    () => {
      reloadFrame.cancel();
      void reloadGallery();
    },
    { immediate: true, deep: true }
  );

  watch(activeCoverColumn, () => {
    void refreshCoverStats();
  });

  watch(requestedColumnIds, () => {
    resyncLastDemand();
  });

  watch(options.prefetchEnabled, enabled => {
    cache.setPrefetchEnabled(enabled);
  });

  onScopeDispose(() => {
    loadGeneration += 1;
    coverStatsGeneration += 1;
  });

  return {
    imageColumns,
    activeCoverColumn,
    titleColumn,
    cardColumns,
    requestedColumnIds,
    totalRows,
    revision,
    reloadToken,
    coverStatsFilled,
    loading,
    errorMessage,
    syncViewport,
    getRow,
    isRangeLoaded,
    reloadGallery,
  };
}

import { useBaseRowSubscription } from '../../rowWindowTransport/useBaseRowSubscription';
import { useFrameBatch } from '@linnya/renderer-ui';
import { buildViewRowQuery } from '../../rowWindowTransport/buildViewRowQuery';
import { errorToString } from '@linnya/foundation';
import type { BaseRowChange, BaseWindowRow } from '@plugin/base/shared';
import { computed, onScopeDispose, shallowRef, watch, type ComputedRef } from 'vue';
import { RowWindowCache, countFilterConditions, type ViewportDemand, type BaseGridColumn, type BaseGridTableSource } from '../../grid';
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
  readonly titleColumnId: ComputedRef<string | null>;
  readonly prefetchEnabled: ComputedRef<boolean>;
}

export interface GalleryViewportDemand {
  readonly visibleFirst: number;
  readonly visibleLast: number;
  readonly renderFirst: number;
  readonly renderLast: number;
}

const FIRST_BLOCK_DEMAND: GalleryViewportDemand = {
  visibleFirst: 0, visibleLast: 0, renderFirst: 0, renderLast: 0,
};

/**
 * 画廊视图运行态：经共用合同 `source.count` + 分块 `RowWindowCache` 按可见窗口懒加载记录，
 * 支持十万级记录只加载当前视口附近的数据块，并在底层表变更时自动刷新；
 * 刷新时先备齐可见卡片再一次换上，期间继续显示原来的卡片。
 */
export function useGalleryRuntime(options: UseGalleryRuntimeOptions) {
  const totalRows = shallowRef(0);
  const revision = shallowRef(0);
  const reloadToken = shallowRef(0);
  const loading = shallowRef(false);
  /** 取到过一次行数后才能判断“没有记录”；刷新期间沿用上一次的结果。 */
  const countLoaded = shallowRef(false);
  /** 当前行数是不是带筛选查出来的，与 totalRows 一起换，空状态按它说明原因。 */
  const resultFiltered = shallowRef(false);
  const errorMessage = shallowRef<string | null>(null);
  const coverStatsFilled = shallowRef<number | null>(null);

  let loadGeneration = 0;
  let disposed = false;
  let coverStatsGeneration = 0;
  let lastDemand: GalleryViewportDemand | null = null;

  let cache = createCache();

  function createCache(): RowWindowCache {
    const created: RowWindowCache = new RowWindowCache({
      prefetchEnabled: options.prefetchEnabled.value,
      onUpdate: () => {
        // 还没换上的新批次到货时不惊动界面。
        if (created === cache) revision.value += 1;
      },
    });
    return created;
  }

  const imageColumns = computed(() => listGalleryImageColumns(options.columns.value));
  const activeCoverColumn = computed(() =>
    resolveGalleryCoverColumn(options.columns.value, options.coverColumnId.value)
  );
  const titleColumn = computed(() => {
    const id = options.titleColumnId.value;
    return id === null
      ? null
      : (options.columns.value.find(column => column.id === id) ?? null);
  });
  const cardColumns = computed(() =>
    resolveGalleryCardColumns(
      options.columns.value,
      titleColumn.value?.id ?? null,
      activeCoverColumn.value?.id ?? null,
      options.cardColumnIds.value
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

  function viewportFor(total: number): ViewportDemand | null {
    // 首次打开，或从“无匹配记录”恢复时，还没有可见范围。先取第一块，换上时卡片已有内容。
    const demand = lastDemand ?? FIRST_BLOCK_DEMAND;
    const columnIds = requestedColumnIds.value;
    if (total <= 0 || columnIds.length === 0 || demand.renderLast < demand.renderFirst) return null;
    return {
      totalRows: total,
      visibleFirst: Math.max(0, Math.min(demand.visibleFirst, total - 1)),
      visibleLast: Math.max(0, Math.min(demand.visibleLast, total - 1)),
      renderFirst: Math.max(0, Math.min(demand.renderFirst, total - 1)),
      renderLast: Math.max(0, Math.min(demand.renderLast, total - 1)),
      columnIds,
    };
  }

  function syncViewport(demand: GalleryViewportDemand): void {
    lastDemand = demand;
    const viewport = viewportFor(totalRows.value);
    if (viewport) cache.syncViewport(viewport);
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

  const reloadFrame = useFrameBatch(() => { void reloadGallery(); });

  async function reloadGallery(): Promise<void> {
    reloadFrame.cancel();
    // 撤销等操作可能在离开画廊后才完成，这时已没有画面要更新。
    if (disposed) return;
    const myGen = ++loadGeneration;
    const query = rowQuery.value;
    const next = createCache();
    next.resetQuery(options.table.value.source, query);
    loading.value = true;
    errorMessage.value = null;
    void refreshCoverStats();
    try {
      const count = await options.table.value.source.count(query);
      if (myGen !== loadGeneration) return;
      const viewport = viewportFor(count);
      if (viewport) await next.loadViewport(viewport);
      if (myGen !== loadGeneration) return;
      cache = next;
      countLoaded.value = true;
      resultFiltered.value = countFilterConditions(query.filter) > 0;
      reloadToken.value += 1;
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
    disposed = true;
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
    countLoaded,
    resultFiltered,
    errorMessage,
    syncViewport,
    getRow,
    isRangeLoaded,
    reloadGallery,
  };
}

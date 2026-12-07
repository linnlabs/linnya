import type { JsonValue } from '@app/schemas';
import type {
  BaseRowChange,
  BaseRowQuery,
  BaseRowWindowSource,
  BaseSort,
  BaseView,
  BaseWindowRow,
} from '@plugin/base/shared';
import { computed, onScopeDispose, shallowRef, watch, type ComputedRef, type Ref } from 'vue';
import {
  buildGroupSections,
  intersectExpandedGroupRanges,
  resolveGroupedFlatRow,
  type GridGroupBucket,
  type GridGroupSection,
} from '../functions/gridGrouping';
import { countFilterConditions } from '../functions/gridViewQuery';
import { RowWindowCache, type RowWindowCacheStats } from '../functions/rowWindowCache';

export interface GridGroupingOptions {
  readonly source: Ref<BaseRowWindowSource>;
  readonly containerId: Ref<string>;
  readonly filter: Ref<BaseView['filter'] | undefined>;
  readonly sorts: Ref<readonly BaseSort[]>;
  readonly groupColumnId: ComputedRef<string | undefined>;
  readonly prefetchEnabled: Ref<boolean>;
}

export type GridGroupedFlatEntry =
  | { readonly kind: 'group-header'; readonly section: GridGroupSection }
  | {
      readonly kind: 'data';
      readonly section: GridGroupSection;
      readonly rowIndexInGroup: number;
      readonly record: BaseWindowRow | undefined;
    };

/**
 * 编排单层分组视图：通过 `source.groups` 读取各组计数，在本地持有折叠状态，
 * 并为当前视口命中的展开分组懒建独立 `RowWindowCache`，支持 10 万行分组高效虚拟滚动。
 */
export function useGridGrouping(options: GridGroupingOptions) {
  const buckets = shallowRef<readonly GridGroupBucket[]>([]);
  const collapsedKeyIds = shallowRef<ReadonlySet<string>>(new Set());
  const revision = shallowRef(0);
  const loadingGroups = shallowRef(false);

  const groupCaches = new Map<string, RowWindowCache>();
  const localConfirmedRowVersions = new Map<string, number>();
  let pendingRowChanges: BaseRowChange[] = [];
  let rowChangeFlushScheduled = false;
  let groupsGeneration = 0;
  let unsubscribe: (() => void) | null = null;
  let lastViewportSync: {
    readonly visibleFirst: number;
    readonly visibleLast: number;
    readonly renderFirst: number;
    readonly renderLast: number;
    readonly columnIds: readonly string[];
  } | null = null;

  const isGrouped = computed(() =>
    Boolean(options.groupColumnId.value && options.source.value.groups)
  );

  const layout = computed(() => buildGroupSections(buckets.value, collapsedKeyIds.value));
  const sections = computed<readonly GridGroupSection[]>(() => layout.value.sections);
  const totalFlatRows = computed(() => layout.value.totalFlatRows);

  function buildBaseQuery(): BaseRowQuery {
    return {
      containerId: options.containerId.value,
      ...(options.filter.value ? { filter: options.filter.value } : {}),
      sorts: options.sorts.value,
    };
  }

  function clearGroupCaches(): void {
    groupCaches.clear();
  }

  function ensureGroupCache(section: GridGroupSection): RowWindowCache {
    const existing = groupCaches.get(section.keyId);
    if (existing) return existing;
    const colId = options.groupColumnId.value;
    const cache = new RowWindowCache({
      prefetchEnabled: options.prefetchEnabled.value,
      onUpdate: () => {
        revision.value += 1;
      },
    });
    if (colId) {
      cache.resetQuery(options.source.value, {
        ...buildBaseQuery(),
        group: { columnId: colId, key: section.key },
      });
    }
    groupCaches.set(section.keyId, cache);
    return cache;
  }

  function syncCurrentViewportToGroups(): void {
    if (!isGrouped.value || !lastViewportSync) return;
    const { visibleFirst, visibleLast, renderFirst, renderLast, columnIds } = lastViewportSync;
    if (columnIds.length === 0 || renderLast < renderFirst) return;

    const overlaps = intersectExpandedGroupRanges(sections.value, renderFirst, renderLast);
    for (const item of overlaps) {
      const cache = ensureGroupCache(item.section);
      const visStart = Math.max(visibleFirst, item.section.firstDataFlatIndex);
      const visEnd = Math.min(visibleLast, item.section.endFlatIndex);
      const visFirstInGroup =
        visStart <= visEnd ? visStart - item.section.firstDataFlatIndex : item.firstInGroup;
      const visLastInGroup =
        visStart <= visEnd ? visEnd - item.section.firstDataFlatIndex : item.lastInGroup;

      cache.syncViewport({
        totalRows: item.section.count,
        visibleFirst: visFirstInGroup,
        visibleLast: visLastInGroup,
        renderFirst: item.firstInGroup,
        renderLast: item.lastInGroup,
        columnIds,
      });
    }
  }

  async function reloadGroups(): Promise<void> {
    const colId = options.groupColumnId.value;
    const groupsFn = options.source.value.groups;
    const myGen = ++groupsGeneration;
    localConfirmedRowVersions.clear();
    clearGroupCaches();
    if (!colId || !groupsFn) {
      buckets.value = [];
      revision.value += 1;
      return;
    }
    loadingGroups.value = true;
    try {
      const reply = await groupsFn(buildBaseQuery(), colId);
      if (myGen !== groupsGeneration) return;
      buckets.value = reply.groups;
      revision.value += 1;
      syncCurrentViewportToGroups();
    } catch {
      if (myGen !== groupsGeneration) return;
      buckets.value = [];
      revision.value += 1;
    } finally {
      if (myGen === groupsGeneration) loadingGroups.value = false;
    }
  }

  function toggleGroupCollapsed(keyId: string): void {
    const next = new Set(collapsedKeyIds.value);
    if (next.has(keyId)) next.delete(keyId);
    else next.add(keyId);
    collapsedKeyIds.value = next;
    revision.value += 1;
    syncCurrentViewportToGroups();
  }

  function expandGroup(keyId: string): void {
    if (!collapsedKeyIds.value.has(keyId)) return;
    const next = new Set(collapsedKeyIds.value);
    next.delete(keyId);
    collapsedKeyIds.value = next;
    revision.value += 1;
    syncCurrentViewportToGroups();
  }

  function syncViewport(params: {
    readonly visibleFirst: number;
    readonly visibleLast: number;
    readonly renderFirst: number;
    readonly renderLast: number;
    readonly columnIds: readonly string[];
  }): void {
    lastViewportSync = params;
    syncCurrentViewportToGroups();
  }

  function resolveFlatRow(flatIndex: number): GridGroupedFlatEntry | null {
    const resolved = resolveGroupedFlatRow(sections.value, flatIndex);
    if (!resolved) return null;
    if (resolved.kind === 'group-header') return resolved;
    const cache = groupCaches.get(resolved.section.keyId);
    return {
      kind: 'data',
      section: resolved.section,
      rowIndexInGroup: resolved.rowIndexInGroup,
      record: cache?.getRow(resolved.rowIndexInGroup),
    };
  }

  function getDataRow(flatIndex: number): BaseWindowRow | undefined {
    const entry = resolveFlatRow(flatIndex);
    return entry?.kind === 'data' ? entry.record : undefined;
  }

  function isRangeLoaded(
    first: number,
    last: number,
    requiredColumnIds?: readonly string[]
  ): boolean {
    const overlaps = intersectExpandedGroupRanges(sections.value, first, last);
    for (const item of overlaps) {
      const cache = groupCaches.get(item.section.keyId);
      if (!cache || !cache.isRangeLoaded(item.firstInGroup, item.lastInGroup, requiredColumnIds)) {
        return false;
      }
    }
    return true;
  }

  function applyConfirmedCellWrite(
    rowId: string,
    columnId: string,
    value: JsonValue,
    version: number
  ): boolean {
    const prevConfirmed = localConfirmedRowVersions.get(rowId) ?? 0;
    if (version > prevConfirmed) {
      localConfirmedRowVersions.set(rowId, version);
    }
    let applied = false;
    for (const cache of groupCaches.values()) {
      if (cache.applyConfirmedCellWrite(rowId, columnId, value, version)) {
        applied = true;
      }
    }
    // 改动分组依据列、或在筛选/排序生效时，行归属或顺序可能改变，需要刷新组列表与计数；
    // 仅改普通列且无筛选排序时，原位更新缓存即可，避免整表组缓存闪白重取。
    const affectsGroupMembership =
      columnId === options.groupColumnId.value ||
      options.sorts.value.length > 0 ||
      countFilterConditions(options.filter.value) > 0;
    if (affectsGroupMembership) {
      void reloadGroups();
    }
    return applied;
  }

  function getAggregatedStats(): RowWindowCacheStats {
    let cachedBlocks = 0;
    let cachedCells = 0;
    let viewportRequests = 0;
    let prefetchRequests = 0;
    let totalRequests = 0;
    let mergedHits = 0;
    let droppedStaleResponses = 0;
    let evictedBlocks = 0;
    for (const cache of groupCaches.values()) {
      const s = cache.getStats();
      cachedBlocks += s.cachedBlocks;
      cachedCells += s.cachedCells;
      viewportRequests += s.viewportRequests;
      prefetchRequests += s.prefetchRequests;
      totalRequests += s.totalRequests;
      mergedHits += s.mergedHits;
      droppedStaleResponses += s.droppedStaleResponses;
      evictedBlocks += s.evictedBlocks;
    }
    return {
      cachedBlocks,
      cachedCells,
      viewportRequests,
      prefetchRequests,
      totalRequests,
      mergedHits,
      droppedStaleResponses,
      evictedBlocks,
    };
  }

  function flushPendingRowChanges(): void {
    rowChangeFlushScheduled = false;
    const batch = pendingRowChanges;
    pendingRowChanges = [];
    if (!isGrouped.value || batch.length === 0) return;

    const hasDynamicCriteria =
      options.sorts.value.length > 0 || countFilterConditions(options.filter.value) > 0;
    const hasUnconfirmedChange = batch.some(change => {
      if (hasDynamicCriteria) return true;
      const confirmed = localConfirmedRowVersions.get(change.rowId);
      return confirmed === undefined || confirmed < change.version;
    });
    if (hasUnconfirmedChange) {
      void reloadGroups();
    }
  }

  function handleRowChange(change: BaseRowChange): void {
    if (!isGrouped.value || change.containerId !== options.containerId.value) return;
    pendingRowChanges.push(change);
    if (rowChangeFlushScheduled) return;
    rowChangeFlushScheduled = true;
    // 推迟两拍微任务，让同步派发变更事件的本地 writeCell 先完成 applyConfirmedCellWrite 登记。
    void Promise.resolve().then(() => Promise.resolve().then(flushPendingRowChanges));
  }

  function bindSubscription(): void {
    unsubscribe?.();
    unsubscribe = null;
    if (!isGrouped.value) return;
    unsubscribe = options.source.value.subscribe(options.containerId.value, handleRowChange);
  }

  watch(
    [options.containerId, options.groupColumnId],
    () => {
      collapsedKeyIds.value = new Set();
    }
  );

  watch(
    [options.source, options.containerId, options.filter, options.sorts, options.groupColumnId],
    () => {
      bindSubscription();
      void reloadGroups();
    },
    { immediate: true, deep: true }
  );

  watch(options.prefetchEnabled, enabled => {
    for (const cache of groupCaches.values()) {
      cache.setPrefetchEnabled(enabled);
    }
  });

  onScopeDispose(() => {
    groupsGeneration += 1;
    unsubscribe?.();
    unsubscribe = null;
    clearGroupCaches();
  });

  return {
    isGrouped,
    sections,
    totalFlatRows,
    collapsedKeyIds,
    loadingGroups,
    revision,
    toggleGroupCollapsed,
    expandGroup,
    syncViewport,
    resolveFlatRow,
    getDataRow,
    isRangeLoaded,
    applyConfirmedCellWrite,
    reloadGroups,
    getAggregatedStats,
  };
}

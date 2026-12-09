import type { JsonValue } from '@app/schemas';
import type { SemanticRecordGroupKey } from '@app/schemas/semantic-field-values';
import type {
  BaseRowChange,
  BaseRowQuery,
  BaseRowWindowSource,
  BaseSort,
  BaseVisibleRowGroups,
  BaseView,
  BaseWindowRow,
} from '@plugin/base/shared';
import { computed, onScopeDispose, shallowRef, watch, type ComputedRef, type Ref } from 'vue';
import type { BaseGridColumn, BaseGridDateGroupUnit } from '../definitions/gridTypes';
import {
  aggregateDateGroupBuckets,
  buildGroupSections,
  intersectExpandedGroupRanges,
  makeGroupCollapseSessionKey,
  readRememberedCollapsedGroupKeys,
  resolveGroupedFlatRow,
  writeRememberedCollapsedGroupKeys,
  type GridGroupBucket,
  type GridGroupSection,
  type GridGroupSubBucket,
} from '../functions/gridGrouping';
import { countFilterConditions } from '../functions/gridViewQuery';
import { RowWindowCache, type RowWindowCacheStats } from '../functions/rowWindowCache';

export interface GridGroupingOptions {
  readonly source: Ref<BaseRowWindowSource>;
  readonly containerId: Ref<string>;
  readonly viewId?: ComputedRef<string | null | undefined>;
  readonly filter: Ref<BaseView['filter'] | undefined>;
  readonly sorts: Ref<readonly BaseSort[]>;
  readonly groupColumnId: ComputedRef<string | undefined>;
  readonly groupColumn?: ComputedRef<BaseGridColumn | undefined>;
  readonly groupDateUnit?: ComputedRef<BaseGridDateGroupUnit | undefined>;
  readonly collapsedGroupKeys?: ComputedRef<readonly string[] | undefined>;
  readonly onCollapsedGroupKeysChange?: (keys: readonly string[]) => void;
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

  const collapseSessionKey = computed<string | null>(() => {
    const colId = options.groupColumnId.value;
    if (!colId) return null;
    const viewId = options.viewId?.value ?? options.source.value.layoutTarget?.viewId ?? null;
    return makeGroupCollapseSessionKey({
      containerId: options.containerId.value,
      viewId,
      groupColumnId: colId,
      dateUnit: options.groupDateUnit?.value,
    });
  });

  function hydrateCollapsedKeys(): void {
    const external = options.collapsedGroupKeys?.value;
    if (external !== undefined) {
      collapsedKeyIds.value = new Set(external);
      return;
    }
    const key = collapseSessionKey.value;
    collapsedKeyIds.value = key ? readRememberedCollapsedGroupKeys(key) : new Set();
  }

  function persistCollapsedKeys(next: ReadonlySet<string>): void {
    const key = collapseSessionKey.value;
    if (key) writeRememberedCollapsedGroupKeys(key, next);
    options.onCollapsedGroupKeysChange?.(Array.from(next));
  }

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

  const aggregatedBuckets = computed(() =>
    aggregateDateGroupBuckets(
      buckets.value,
      options.groupColumn?.value,
      options.groupDateUnit?.value
    )
  );
  const layout = computed(() => buildGroupSections(aggregatedBuckets.value, collapsedKeyIds.value));
  const sections = computed<readonly GridGroupSection[]>(() => layout.value.sections);
  const totalFlatRows = computed(() => layout.value.totalFlatRows);

  const visibleRowGroups = computed<BaseVisibleRowGroups | undefined>(() => {
    const columnId = options.groupColumnId.value;
    if (!isGrouped.value || !columnId) return;
    return {
      columnId,
      keys: sections.value.flatMap(section =>
        section.collapsed ? [] : section.subBuckets?.map(bucket => bucket.key) ?? [section.key]
      ),
    };
  });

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

  function ensureCacheForKey(keyId: string, key: SemanticRecordGroupKey): RowWindowCache {
    const existing = groupCaches.get(keyId);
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
        group: { columnId: colId, key },
      });
    }
    groupCaches.set(keyId, cache);
    return cache;
  }

  function resolveSubBucketAt(
    section: GridGroupSection,
    rowIndexInGroup: number
  ): { readonly keyId: string; readonly key: SemanticRecordGroupKey; readonly indexInSub: number } | null {
    const subs = section.subBuckets;
    if (!subs || subs.length === 0) {
      return { keyId: section.keyId, key: section.key, indexInSub: rowIndexInGroup };
    }
    for (const sub of subs) {
      if (rowIndexInGroup >= sub.startInSection && rowIndexInGroup < sub.startInSection + sub.count) {
        return { keyId: sub.keyId, key: sub.key, indexInSub: rowIndexInGroup - sub.startInSection };
      }
    }
    return null;
  }

  function intersectSectionSubBuckets(
    subs: readonly GridGroupSubBucket[],
    firstInGroup: number,
    lastInGroup: number
  ): readonly {
    readonly sub: GridGroupSubBucket;
    readonly firstInSub: number;
    readonly lastInSub: number;
  }[] {
    const hits: {
      readonly sub: GridGroupSubBucket;
      readonly firstInSub: number;
      readonly lastInSub: number;
    }[] = [];
    for (const sub of subs) {
      const subEnd = sub.startInSection + sub.count - 1;
      if (subEnd < firstInGroup) continue;
      if (sub.startInSection > lastInGroup) break;
      const start = Math.max(firstInGroup, sub.startInSection) - sub.startInSection;
      const end = Math.min(lastInGroup, subEnd) - sub.startInSection;
      if (start <= end) {
        hits.push({ sub, firstInSub: start, lastInSub: end });
      }
    }
    return hits;
  }

  function syncCurrentViewportToGroups(): void {
    if (!isGrouped.value || !lastViewportSync) return;
    const { visibleFirst, visibleLast, renderFirst, renderLast, columnIds } = lastViewportSync;
    if (columnIds.length === 0 || renderLast < renderFirst) return;

    const overlaps = intersectExpandedGroupRanges(sections.value, renderFirst, renderLast);
    for (const item of overlaps) {
      const visStart = Math.max(visibleFirst, item.section.firstDataFlatIndex);
      const visEnd = Math.min(visibleLast, item.section.endFlatIndex);
      const visFirstInGroup =
        visStart <= visEnd ? visStart - item.section.firstDataFlatIndex : item.firstInGroup;
      const visLastInGroup =
        visStart <= visEnd ? visEnd - item.section.firstDataFlatIndex : item.lastInGroup;

      const subs = item.section.subBuckets;
      if (subs && subs.length > 0) {
        const subHits = intersectSectionSubBuckets(subs, item.firstInGroup, item.lastInGroup);
        for (const hit of subHits) {
          const cache = ensureCacheForKey(hit.sub.keyId, hit.sub.key);
          const subEnd = hit.sub.startInSection + hit.sub.count - 1;
          const vStart = Math.max(visFirstInGroup, hit.sub.startInSection);
          const vEnd = Math.min(visLastInGroup, subEnd);
          cache.syncViewport({
            totalRows: hit.sub.count,
            visibleFirst: vStart <= vEnd ? vStart - hit.sub.startInSection : hit.firstInSub,
            visibleLast: vStart <= vEnd ? vEnd - hit.sub.startInSection : hit.lastInSub,
            renderFirst: hit.firstInSub,
            renderLast: hit.lastInSub,
            columnIds,
          });
        }
        continue;
      }

      const cache = ensureCacheForKey(item.section.keyId, item.section.key);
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
    persistCollapsedKeys(next);
    revision.value += 1;
    syncCurrentViewportToGroups();
  }

  function expandGroup(keyId: string): void {
    if (!collapsedKeyIds.value.has(keyId)) return;
    const next = new Set(collapsedKeyIds.value);
    next.delete(keyId);
    collapsedKeyIds.value = next;
    persistCollapsedKeys(next);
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
    const subTarget = resolveSubBucketAt(resolved.section, resolved.rowIndexInGroup);
    const cache = subTarget ? groupCaches.get(subTarget.keyId) : undefined;
    return {
      kind: 'data',
      section: resolved.section,
      rowIndexInGroup: resolved.rowIndexInGroup,
      record: subTarget ? cache?.getRow(subTarget.indexInSub) : undefined,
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
      const subs = item.section.subBuckets;
      if (subs && subs.length > 0) {
        const subHits = intersectSectionSubBuckets(subs, item.firstInGroup, item.lastInGroup);
        for (const hit of subHits) {
          const cache = groupCaches.get(hit.sub.keyId);
          if (!cache || !cache.isRangeLoaded(hit.firstInSub, hit.lastInSub, requiredColumnIds)) {
            return false;
          }
        }
        continue;
      }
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
    [collapseSessionKey, () => options.collapsedGroupKeys?.value],
    () => {
      hydrateCollapsedKeys();
      revision.value += 1;
      syncCurrentViewportToGroups();
    },
    { immediate: true, deep: true }
  );

  watch(
    () => options.groupDateUnit?.value,
    () => {
      revision.value += 1;
      syncCurrentViewportToGroups();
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
    visibleRowGroups,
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

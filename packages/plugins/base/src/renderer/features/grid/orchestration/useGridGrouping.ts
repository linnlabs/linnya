import { emptyGroupCacheStats, GroupRowWindowCaches } from '../functions/groupRowWindowCaches';
import type { GridRecordAddress } from '../functions/readGridRange';
import { buildViewRowQuery } from '../../rowWindowTransport/buildViewRowQuery';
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
import type { PrepareGridSelection } from '../definitions/gridSelectionWindow';
import {
  aggregateDateGroupBuckets,
  buildGroupSections,
  intersectExpandedGroupRanges,
  makeGroupCollapseSessionKey,
  nearestGroupedDataIndex,
  readRememberedCollapsedGroupKeys,
  resolveGroupedFlatRow,
  writeRememberedCollapsedGroupKeys,
  type GridGroupBucket,
  type GridGroupSection,
  type GridGroupSubBucket,
} from '../functions/gridGrouping';
import { countFilterConditions } from '../functions/gridViewQuery';
import { RowWindowCache, sameWindowDemand, type GridViewportDemand, type RowWindowCacheStats, type ViewportDemand } from '../functions/rowWindowCache';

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
  readonly identity?: Ref<string | BaseRowWindowSource>;
  readonly windowRevision?: Ref<number | undefined>;
  readonly viewportFor?: (total: number, sections: readonly GridGroupSection[]) => ViewportDemand;
  readonly prepareSelection?: PrepareGridSelection;
  readonly onLocalLayoutChange?: (previous: readonly GridGroupSection[], next: readonly GridGroupSection[]) => void;
  readonly onPublish?: () => void;
  readonly deferRefresh?: () => boolean;
  /** 显示着随行内改动一起变的系统列。 */
  readonly showsEditStamp?: () => boolean;
}

interface GroupWindow {
  readonly source: BaseRowWindowSource;
  readonly query: BaseRowQuery;
  readonly columnId: string;
  readonly column: BaseGridColumn | undefined;
  readonly dateUnit: BaseGridDateGroupUnit | undefined;
  readonly buckets: readonly GridGroupBucket[];
  readonly recordCount: number;
  readonly caches: GroupRowWindowCaches;
}

export type GridGroupedFlatEntry =
  | { readonly kind: 'group-header'; readonly section: GridGroupSection }
  | {
      readonly kind: 'data';
      readonly section: GridGroupSection;
      readonly rowIndexInGroup: number;
      readonly record: BaseWindowRow | undefined;
      readonly address?: GridRecordAddress;
    };

/**
 * 编排单层分组视图：通过 `source.groups` 读取各组计数，在本地持有折叠状态，
 * 并为当前视口命中的展开分组懒建独立 `RowWindowCache`，支持 10 万行分组高效虚拟滚动。
 */
export function useGridGrouping(options: GridGroupingOptions) {
  const active = shallowRef<GroupWindow>();
  let loading: GroupWindow | undefined;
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

  function readCollapsedKeys(): ReadonlySet<string> {
    const external = options.collapsedGroupKeys?.value;
    if (external !== undefined) {
      return new Set(external);
    }
    const key = collapseSessionKey.value;
    return key ? readRememberedCollapsedGroupKeys(key) : new Set();
  }

  function persistCollapsedKeys(next: ReadonlySet<string>): void {
    const key = collapseSessionKey.value;
    if (key) writeRememberedCollapsedGroupKeys(key, next);
    options.onCollapsedGroupKeysChange?.(Array.from(next));
  }

  let pendingRowChanges: BaseRowChange[] = [];
  let rowChangeFlushScheduled = false;
  let groupsGeneration = 0;
  let unsubscribe: (() => void) | null = null;
  let lastViewportSync: GridViewportDemand | null = null;

  const isGrouped = computed(() =>
    Boolean(options.groupColumnId.value && options.source.value.groups)
  );

  function layoutFor(window: GroupWindow | undefined, collapsed: ReadonlySet<string>) {
    const buckets = window
      ? aggregateDateGroupBuckets(window.buckets, window.column, window.dateUnit)
      : [];
    return buildGroupSections(buckets, collapsed);
  }
  const layout = computed(() => layoutFor(active.value, collapsedKeyIds.value));
  const sections = computed(() => layout.value.sections);
  const totalFlatRows = computed(() => layout.value.totalFlatRows);
  const displayedColumn = computed(() => active.value?.column);
  const groupsLoaded = computed(() => active.value !== undefined);
  const displayedDateUnit = computed(() => active.value?.dateUnit);

  const visibleRowGroups = computed<BaseVisibleRowGroups | undefined>(() => {
    const columnId = active.value?.columnId;
    if (!columnId) return;
    return {
      columnId,
      keys: sections.value.flatMap(section =>
        section.collapsed ? [] : section.subBuckets?.map(bucket => bucket.key) ?? [section.key]
      ),
    };
  });

  const rowQuery = computed(() => buildViewRowQuery({ containerId: options.containerId.value, filter: options.filter.value, sorts: options.sorts.value }));

  function dispose(window: GroupWindow | undefined): void {
    for (const cache of window?.caches.values() ?? []) cache.dispose();
  }

  function ensureCacheForKey(window: GroupWindow, keyId: string, key: SemanticRecordGroupKey): RowWindowCache {
    const existing = window.caches.get(keyId);
    if (existing) {
      window.caches.touch(keyId, existing);
      return existing;
    }
    const cache = new RowWindowCache({
      prefetchEnabled: active.value === window && options.prefetchEnabled.value,
      onUpdate: () => {
        window.caches.trim();
        if (active.value === window) revision.value++;
      },
    });
    cache.resetQuery(window.source, { ...window.query, group: { columnId: window.columnId, key } });
    window.caches.touch(keyId, cache);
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

  function syncGroupWindows(
    window: GroupWindow,
    nextSections: readonly GridGroupSection[],
    demand: GridViewportDemand,
    prepare = false
  ): Promise<boolean>[] {
    const { visibleFirst, visibleLast, renderFirst, renderLast, columnIds } = demand;
    const pending: Promise<boolean>[] = [];
    if (columnIds.length === 0 || renderLast < renderFirst) return pending;
    const load = (cache: RowWindowCache, viewport: ViewportDemand) => {
      if (prepare) pending.push(cache.loadViewport(viewport));
      else cache.syncViewport(viewport);
    };

    window.caches.visible.clear();
    const overlaps = intersectExpandedGroupRanges(nextSections, renderFirst, renderLast);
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
          const cache = ensureCacheForKey(window, hit.sub.keyId, hit.sub.key);
          const subEnd = hit.sub.startInSection + hit.sub.count - 1;
          const vStart = Math.max(visFirstInGroup, hit.sub.startInSection);
          const vEnd = Math.min(visLastInGroup, subEnd);
          load(cache, {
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

      const cache = ensureCacheForKey(window, item.section.keyId, item.section.key);
      load(cache, {
        totalRows: item.section.count,
        visibleFirst: visFirstInGroup,
        visibleLast: visLastInGroup,
        renderFirst: item.firstInGroup,
        renderLast: item.lastInGroup,
        columnIds,
      });
    }
    window.caches.trim();
    return pending;
  }

  function syncCurrentViewportToGroups(): void {
    if (active.value && lastViewportSync) {
      syncGroupWindows(active.value, sections.value, lastViewportSync);
    }
  }

  function readGroupRow(window: GroupWindow, sections: readonly GridGroupSection[], flatIndex: number) {
    const position = resolveGroupedFlatRow(sections, flatIndex);
    if (position?.kind !== 'data') return;
    const target = resolveSubBucketAt(position.section, position.rowIndexInGroup);
    if (target) return window.caches.get(target.keyId)?.getRow(target.indexInSub);
  }

  async function locateGroupRow(
    window: GroupWindow,
    sections: readonly GridGroupSection[],
    rowId: string,
    { preferred, includeCollapsed = false }: { readonly preferred?: string; readonly includeCollapsed?: boolean } = {}
  ): Promise<{ section: GridGroupSection; indexInGroup: number } | null> {
    let cached: { section: GridGroupSection; indexInGroup: number } | undefined;
    const unresolved: { section: GridGroupSection; key: SemanticRecordGroupKey; offset: number }[] = [];
    for (const section of sections) {
      if (section.collapsed && !includeCollapsed) continue;
      const buckets = section.subBuckets ?? [{ ...section, startInSection: 0 }];
      for (const bucket of buckets) {
        const cache = window.caches.get(bucket.keyId);
        const index = cache?.getRowIndex(rowId);
        if (index !== undefined) {
          const found = { section, indexInGroup: bucket.startInSection + index };
          if (section.keyId === preferred) return found;
          cached ??= found;
        } else if (!cache?.isRangeLoaded(0, bucket.count - 1)) {
          unresolved.push({ section, key: bucket.key, offset: bucket.startInSection });
        }
      }
    }
    // 即使另一组已加载同一条多选记录，也先确认原来选中的组内出现位置。
    const preferredQueries = unresolved.filter(({ section }) => section.keyId === preferred);
    const otherQueries = cached ? [] : unresolved.filter(({ section }) => section.keyId !== preferred);
    if (!cached && unresolved.length && await window.source.locate(window.query, rowId) === null) return null;
    for (const { section, key, offset } of [...preferredQueries, ...otherQueries]) {
      const index = await window.source.locate({ ...window.query, group: { columnId: window.columnId, key } }, rowId);
      if (index !== null) return { section, indexInGroup: offset + index };
    }
    return cached ?? null;
  }

  async function reloadGroups(): Promise<void> {
    if (options.deferRefresh?.()) return;
    const columnId = options.groupColumnId.value;
    const source = options.source.value;
    const groupsFn = source.groups;
    const myGen = ++groupsGeneration;
    dispose(loading);
    loading = undefined;
    if (!columnId || !groupsFn) {
      loadingGroups.value = false;
      return;
    }
    const query = rowQuery.value;
    loadingGroups.value = true;
    try {
      const [reply, recordCount] = await Promise.all([groupsFn(query, columnId), source.count(query)]);
      if (myGen !== groupsGeneration || options.deferRefresh?.()) return;
      const next: GroupWindow = {
        source, query, recordCount, columnId, column: options.groupColumn?.value,
        dateUnit: options.groupDateUnit?.value, buckets: reply.groups, caches: new GroupRowWindowCaches(),
      };
      loading = next;
      let collapsed = readCollapsedKeys();
      const viewportFor = options.viewportFor;
      if (viewportFor) {
        // 未发布的组头和行使用同一套分组坐标，包括屏幕下边缘命中的最后一组。
        for (;;) {
          const layout = layoutFor(next, collapsed);
          const demand = viewportFor(layout.totalFlatRows, layout.sections);
          const ready = await Promise.all(syncGroupWindows(next, layout.sections, demand, true));
          if (myGen !== groupsGeneration || options.deferRefresh?.()) return;
          const current = readCollapsedKeys();
          const currentLayout = layoutFor(next, current);
          if (!sameWindowDemand(demand, viewportFor(currentLayout.totalFlatRows, currentLayout.sections)) ||
              !sameCollapsedKeys(current, collapsed)) {
            collapsed = current;
            continue;
          }
          if (ready.some(loaded => !loaded)) return;
          const adoptSelection = await options.prepareSelection?.({
            rowCount: layout.totalFlatRows,
            resolveRowId: index => readGroupRow(next, layout.sections, index)?.rowId ?? null,
            async locateRow(rowId, previousIndex) {
              const previous = active.value?.columnId === next.columnId
                ? resolveGroupedFlatRow(sections.value, previousIndex)?.section.keyId
                : undefined;
              const located = await locateGroupRow(next, layout.sections, rowId, { preferred: previous });
              return located ? located.section.firstDataFlatIndex + located.indexInGroup : null;
            },
            nearestDataIndex: index => nearestGroupedDataIndex(layout.sections, index),
          });
          if (myGen !== groupsGeneration || options.deferRefresh?.()) return;
          const latest = readCollapsedKeys();
          if (sameCollapsedKeys(latest, collapsed) &&
              sameWindowDemand(demand, viewportFor(layout.totalFlatRows, layout.sections)) &&
              (!adoptSelection || adoptSelection())) break;
          collapsed = latest;
        }
      }
      dispose(active.value);
      active.value = next;
      loading = undefined;
      collapsedKeyIds.value = collapsed;
      for (const cache of next.caches.values()) cache.setPrefetchEnabled(options.prefetchEnabled.value);
      revision.value++;
      if (options.onPublish) options.onPublish();
      else syncCurrentViewportToGroups();
    } catch {
      // 保留上一次完整的分组窗口。数据源负责展示读取错误。
    } finally {
      if (myGen === groupsGeneration) {
        dispose(loading);
        loading = undefined;
        loadingGroups.value = false;
      }
    }
  }

  function applyCollapsedKeys(next: ReadonlySet<string>): void {
    const previous = sections.value;
    collapsedKeyIds.value = next;
    options.onLocalLayoutChange?.(previous, sections.value);
    revision.value++;
    syncCurrentViewportToGroups();
  }

  function toggleGroupCollapsed(keyId: string): void {
    const next = new Set(collapsedKeyIds.value);
    if (next.has(keyId)) next.delete(keyId);
    else next.add(keyId);
    applyCollapsedKeys(next);
    persistCollapsedKeys(next);
  }

  /** 一次折叠或展开全部组；与逐个点击走同一条保存路径。 */
  function setAllGroupsCollapsed(collapsed: boolean): void {
    const next = new Set(collapsed ? sections.value.map(section => section.keyId) : []);
    applyCollapsedKeys(next);
    persistCollapsedKeys(next);
  }

  function expandGroup(keyId: string): void {
    if (!collapsedKeyIds.value.has(keyId)) return;
    const next = new Set(collapsedKeyIds.value);
    next.delete(keyId);
    applyCollapsedKeys(next);
    persistCollapsedKeys(next);
  }

  function syncViewport(params: GridViewportDemand): void {
    lastViewportSync = params;
    syncCurrentViewportToGroups();
  }

  function resolveFlatRow(
    flatIndex: number,
    resolveSourceIndex?: (index: number, section: GridGroupSection) => number
  ): GridGroupedFlatEntry | null {
    const resolved = resolveGroupedFlatRow(sections.value, flatIndex);
    if (!resolved) return null;
    if (resolved.kind === 'group-header') return resolved;
    const sourceIndex = resolveSourceIndex?.(flatIndex, resolved.section) ?? flatIndex;
    const subTarget = resolveSubBucketAt(resolved.section, sourceIndex - resolved.section.firstDataFlatIndex);
    const cache = subTarget ? active.value?.caches.get(subTarget.keyId) : undefined;
    return {
      kind: 'data',
      section: resolved.section,
      rowIndexInGroup: resolved.rowIndexInGroup,
      address: subTarget && active.value ? { index: subTarget.indexInSub, group: { columnId: active.value.columnId, key: subTarget.key } } : undefined,
      record: subTarget ? cache?.getRow(subTarget.indexInSub) : undefined,
    };
  }

  function getDataRow(
    flatIndex: number,
    resolveSourceIndex?: (index: number, section: GridGroupSection) => number
  ): BaseWindowRow | undefined {
    const entry = resolveFlatRow(flatIndex, resolveSourceIndex);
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
          const cache = active.value?.caches.get(hit.sub.keyId);
          if (!cache || !cache.isRangeLoaded(hit.firstInSub, hit.lastInSub, requiredColumnIds)) {
            return false;
          }
        }
        continue;
      }
      const cache = active.value?.caches.get(item.section.keyId);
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
    let applied = false;
    for (const cache of active.value?.caches.values() ?? []) {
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
    return active.value?.caches.getStats() ?? emptyGroupCacheStats();
  }

  function flushPendingRowChanges(): void {
    rowChangeFlushScheduled = false;
    const batch = pendingRowChanges;
    pendingRowChanges = [];
    if (!isGrouped.value || batch.length === 0) return;

    const hasDynamicCriteria =
      options.sorts.value.length > 0 ||
      countFilterConditions(options.filter.value) > 0 ||
      options.showsEditStamp?.() === true;
    const hasUnconfirmedChange = batch.some(change => {
      if (hasDynamicCriteria) return true;
      for (const cache of active.value?.caches.values() ?? []) {
        if (cache.includesVersion(change.rowId, change.version)) return false;
      }
      return true;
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

  const querySignature = computed(() => JSON.stringify(rowQuery.value));
  watch(
    [options.identity ?? options.source, querySignature, collapseSessionKey,
      () => options.windowRevision?.value],
    () => { void reloadGroups(); },
    { immediate: true }
  );

  watch([options.source, options.containerId, isGrouped], bindSubscription, { immediate: true });
  watch(() => options.collapsedGroupKeys?.value, () => {
    if (active.value?.columnId !== options.groupColumnId.value ||
        active.value?.dateUnit !== options.groupDateUnit?.value) return;
    const next = readCollapsedKeys();
    if (sameCollapsedKeys(next, collapsedKeyIds.value)) return;
    applyCollapsedKeys(next);
  });

  function release(): void {
    dispose(active.value);
    active.value = undefined;
  }

  watch(options.prefetchEnabled, enabled => {
    for (const cache of active.value?.caches.values() ?? []) {
      cache.setPrefetchEnabled(enabled);
    }
  });

  onScopeDispose(() => {
    groupsGeneration += 1;
    // 排着队的行变更随界面一起作废，否则离开后还会再取一次分组。
    pendingRowChanges = [];
    unsubscribe?.();
    unsubscribe = null;
    dispose(loading);
    release();
  });

  return {
    isGrouped,
    sections,
    totalFlatRows,
    recordCount: computed(() => active.value?.recordCount ?? 0),
    /** 已发布的分组是不是带筛选查出来的，与 recordCount 同属一份结果。 */
    resultFiltered: computed(() => countFilterConditions(active.value?.query.filter) > 0),
    displayedColumn,
    displayedDateUnit,
    release,
    collapsedKeyIds,
    loadingGroups,
    groupsLoaded,
    visibleRowGroups,
    revision,
    toggleGroupCollapsed,
    setAllGroupsCollapsed,
    expandGroup,
    syncViewport,
    resolveFlatRow,
    getDataRow,
    locateRow: (rowId: string, includeCollapsed: boolean) => active.value
      ? locateGroupRow(active.value, sections.value, rowId, { includeCollapsed })
      : Promise.resolve(null),
    isRangeLoaded,
    applyConfirmedCellWrite,
    reloadGroups,
    getAggregatedStats,
  };
}

function sameCollapsedKeys(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
  return a.size === b.size && [...a].every(key => b.has(key));
}

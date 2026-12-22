import type { JsonValue } from '@app/schemas';
import type { BaseRowQuery, BaseRowWindowSource, BaseWindowRow } from '@plugin/base/shared';
import { onScopeDispose, shallowRef, watch, type Ref } from 'vue';
import { RowWindowCache, sameWindowDemand, type ViewportDemand } from '../functions/rowWindowCache';
import { countFilterConditions } from '../functions/gridViewQuery';
import type { PrepareGridSelection } from '../definitions/gridSelectionWindow';
import { clamp } from '@linnya/foundation';

interface RowWindowControllerOptions {
  readonly source: Ref<BaseRowWindowSource>;
  readonly query: Ref<BaseRowQuery>;
  readonly identity: Ref<string | BaseRowWindowSource>;
  readonly enabled: Ref<boolean>;
  readonly windowRevision: Ref<number | undefined>;
  readonly prefetchEnabled: Ref<boolean>;
  readonly viewportFor: (count: number) => ViewportDemand;
  readonly prepareSelection: PrepareGridSelection;
  readonly onPublish: () => void;
  readonly deferRefresh: () => boolean;
  /** 显示着随行内改动一起变的系统列。 */
  readonly showsEditStamp: () => boolean;
}

/** 行数与可见块组成同一份展示窗口。刷新期间，滚动仍由已发布窗口服务。 */
export function useRowWindowController(options: RowWindowControllerOptions) {
  const rowCount = shallowRef(0);
  const countLoaded = shallowRef(false);
  /** 已发布的行数是不是带筛选查出来的。换筛选后旧行数还会留一会儿，空状态要按它自己的筛选说明原因。 */
  const resultFiltered = shallowRef(false);
  const revision = shallowRef(0);
  let active: RowWindowCache | undefined;
  let loading: RowWindowCache | undefined;
  let refreshPromise: Promise<void> | undefined;
  let disposed = false;
  let rowRefreshScheduled = false;

  function scheduleRowRefresh(): void {
    if (rowRefreshScheduled) return;
    rowRefreshScheduled = true;
    // 同一次提交的变更按行逐条送达；窗口只重读一次，不随变更行数增加请求。
    void Promise.resolve().then(() => {
      rowRefreshScheduled = false;
      if (!disposed) void refresh();
    });
  }

  function discardLoading(): void {
    loading?.dispose();
    loading = undefined;
    refreshPromise = undefined;
  }

  async function load(cache: RowWindowCache, source: BaseRowWindowSource, query: BaseRowQuery) {
    try {
      const count = await source.count(query);
      if (loading !== cache || options.deferRefresh()) return;
      // 用户可在取数期间继续滚动。按提交那一刻的视口补齐窗口再替换。
      let demand = options.viewportFor(count);
      for (;;) {
        const ready = await cache.loadViewport(demand);
        if (loading !== cache || options.deferRefresh()) return;
        const current = options.viewportFor(count);
        if (!sameWindowDemand(demand, current)) {
          demand = current;
          continue;
        }
        if (!ready) return;
        const adoptSelection = await options.prepareSelection({
          rowCount: count,
          resolveRowId: index => cache.getRow(index)?.rowId ?? null,
          locateRow: rowId =>
            cache.getRowIndex(rowId) ??
            (cache.isRangeLoaded(0, count - 1) ? null : source.locate(query, rowId)),
          nearestDataIndex: index => (count ? clamp(index, 0, count - 1) : null),
        });
        if (loading !== cache || options.deferRefresh()) return;
        const latest = options.viewportFor(count);
        if (sameWindowDemand(demand, latest) && adoptSelection()) break;
        demand = latest;
      }
      active?.dispose();
      active = cache;
      active.setPrefetchEnabled(options.prefetchEnabled.value);
      loading = undefined;
      rowCount.value = count;
      resultFiltered.value = countFilterConditions(query.filter) > 0;
      countLoaded.value = true;
      revision.value++;
      options.onPublish();
    } catch {
      // 数据源负责报告读取错误；已显示的行仍可保留。
    } finally {
      if (loading === cache) discardLoading();
    }
  }

  function refresh(): Promise<void> | undefined {
    if (!options.enabled.value || options.deferRefresh()) return;
    discardLoading();
    const source = options.source.value;
    const query = options.query.value;
    const cache = new RowWindowCache({
      prefetchEnabled: false,
      onUpdate: () => {
        if (active === cache) revision.value++;
      },
    });
    cache.resetQuery(source, query);
    loading = cache;
    refreshPromise = load(cache, source, query);
    return refreshPromise;
  }

  watch(
    [options.enabled, options.identity, options.query, options.windowRevision],
    () => {
      if (options.enabled.value) void refresh();
      else discardLoading();
    },
    { immediate: true }
  );

  watch(
    [options.source, () => options.query.value.containerId],
    ([source, containerId], _, cleanup) => {
      cleanup(
        source.subscribe(containerId, change => {
          if (!options.enabled.value || change.containerId !== containerId) return;
          const query = options.query.value;
          if (
            query.sorts.length ||
            countFilterConditions(query.filter) ||
            options.showsEditStamp() ||
            !active?.includesVersion(change.rowId, change.version)
          ) {
            scheduleRowRefresh();
          }
        })
      );
    },
    { immediate: true }
  );

  watch(options.prefetchEnabled, enabled => active?.setPrefetchEnabled(enabled));
  onScopeDispose(() => {
    disposed = true;
    discardLoading();
    active?.dispose();
  });

  return {
    rowCount,
    countLoaded,
    resultFiltered,
    revision,
    refresh,
    waitForRefresh: () => refreshPromise,
    syncViewport(demand: ViewportDemand) {
      active?.syncViewport(demand);
    },
    getRow(index: number): BaseWindowRow | undefined {
      return active?.getRow(index);
    },
    isRangeLoaded(first: number, last: number, columns?: readonly string[]) {
      return rowCount.value === 0 || Boolean(active?.isRangeLoaded(first, last, columns));
    },
    applyConfirmedCellWrite(rowId: string, columnId: string, value: JsonValue, version: number) {
      return active?.applyConfirmedCellWrite(rowId, columnId, value, version) ?? false;
    },
    getStats: () => active?.getStats() ?? loading?.getStats() ?? emptyStats,
  };
}

const emptyStats = new RowWindowCache().getStats();

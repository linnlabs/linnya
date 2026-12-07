import type { JsonValue } from '@app/schemas';
import type {
  BaseRowQuery,
  BaseRowWindowSource,
  BaseSort,
  BaseView,
  BaseWindowRow,
} from '@plugin/base/shared';
import { onScopeDispose, shallowRef, type Ref } from 'vue';
import { RowWindowCache, type RowWindowCacheStats } from '../functions/rowWindowCache';

export interface RowWindowControllerOptions {
  readonly source: Ref<BaseRowWindowSource>;
  readonly containerId: Ref<string>;
  readonly filter: Ref<BaseView['filter'] | undefined>;
  readonly sorts: Ref<readonly BaseSort[]>;
  readonly prefetchEnabled: Ref<boolean>;
}

/**
 * 把框架无关的 RowWindowCache 接入 Vue 生命周期，负责计数查询、变更订阅与世代同步。
 */
export function useRowWindowController(options: RowWindowControllerOptions) {
  const rowCount = shallowRef(0);
  const countLoaded = shallowRef(false);
  const revision = shallowRef(0);
  let countGeneration = 0;
  let unsubscribe: (() => void) | null = null;

  const cache = new RowWindowCache({
    prefetchEnabled: options.prefetchEnabled.value,
    onUpdate: () => {
      revision.value += 1;
    },
  });

  function buildQuery(): BaseRowQuery {
    return {
      containerId: options.containerId.value,
      ...(options.filter.value ? { filter: options.filter.value } : {}),
      sorts: options.sorts.value,
    };
  }

  async function refreshCount(): Promise<void> {
    const currentGeneration = countGeneration;
    const count = await options.source.value.count(buildQuery());
    if (currentGeneration !== countGeneration) return;
    rowCount.value = count;
    countLoaded.value = true;
    revision.value += 1;
  }

  function resubscribe(): void {
    if (unsubscribe) {
      unsubscribe();
      unsubscribe = null;
    }
    unsubscribe = options.source.value.subscribe(options.containerId.value, change => {
      cache.handleRowChange(change);
      void refreshCount();
    });
  }

  function reset(): void {
    countGeneration += 1;
    countLoaded.value = false;
    cache.setPrefetchEnabled(options.prefetchEnabled.value);
    cache.resetQuery(options.source.value, buildQuery());
    resubscribe();
    void refreshCount();
  }

  function setPrefetchEnabled(enabled: boolean): void {
    cache.setPrefetchEnabled(enabled);
  }

  function syncViewport(params: {
    readonly visibleFirst: number;
    readonly visibleLast: number;
    readonly renderFirst: number;
    readonly renderLast: number;
    readonly columnIds: readonly string[];
  }): void {
    cache.syncViewport({
      totalRows: rowCount.value,
      ...params,
    });
  }

  function getRow(index: number): BaseWindowRow | undefined {
    return cache.getRow(index);
  }

  function isRangeLoaded(first: number, last: number, columnIds?: readonly string[]): boolean {
    if (rowCount.value === 0) return true;
    return cache.isRangeLoaded(first, last, columnIds);
  }

  function applyConfirmedCellWrite(
    rowId: string,
    columnId: string,
    value: JsonValue,
    version: number
  ): boolean {
    return cache.applyConfirmedCellWrite(rowId, columnId, value, version);
  }

  function getStats(): RowWindowCacheStats {
    return cache.getStats();
  }

  cache.resetQuery(options.source.value, buildQuery());
  resubscribe();
  void refreshCount();

  onScopeDispose(() => {
    countGeneration += 1;
    if (unsubscribe) {
      unsubscribe();
      unsubscribe = null;
    }
    cache.dispose();
  });

  return {
    rowCount,
    countLoaded,
    revision,
    reset,
    refreshCount,
    setPrefetchEnabled,
    syncViewport,
    getRow,
    isRangeLoaded,
    applyConfirmedCellWrite,
    getStats,
  };
}

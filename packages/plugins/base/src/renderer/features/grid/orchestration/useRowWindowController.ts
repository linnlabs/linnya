import type { BaseRowQuery, BaseRowWindowSource, BaseSort, BaseWindowRow } from '@plugin/base/shared';
import { onScopeDispose, shallowRef, triggerRef, type Ref } from 'vue';

export interface RowWindowControllerOptions {
  readonly source: Ref<BaseRowWindowSource>;
  readonly containerId: Ref<string>;
  readonly sorts: Ref<readonly BaseSort[]>;
  readonly columnIds: Ref<readonly string[]>;
}

/**
 * Step 1 阶段最小窗口读取控制器：负责读取总行数、按当前可见行区间直接取数和订阅变更。
 * 分块缓存、同块合并和按滚动方向预取在下一步接入。
 */
export function useRowWindowController(options: RowWindowControllerOptions) {
  const rowCount = shallowRef(0);
  const revision = shallowRef(0);
  const rowsByIndex = new Map<number, BaseWindowRow>();
  let generation = 0;
  let requestCount = 0;
  let lastRequestedKey = '';
  let unsubscribe: (() => void) | null = null;

  function buildQuery(): BaseRowQuery {
    return {
      containerId: options.containerId.value,
      sorts: options.sorts.value,
    };
  }

  function reset(): void {
    generation += 1;
    rowsByIndex.clear();
    lastRequestedKey = '';
    triggerRef(revision);
    void refreshCount();
    resubscribe();
  }

  async function refreshCount(): Promise<void> {
    const currentGeneration = generation;
    const count = await options.source.value.count(buildQuery());
    if (currentGeneration !== generation) return;
    rowCount.value = count;
    triggerRef(revision);
  }

  function resubscribe(): void {
    if (unsubscribe) {
      unsubscribe();
      unsubscribe = null;
    }
    unsubscribe = options.source.value.subscribe(options.containerId.value, () => {
      rowsByIndex.clear();
      lastRequestedKey = '';
      triggerRef(revision);
    });
  }

  function ensureRange(first: number, last: number, columnIds: readonly string[]): void {
    if (last < first || rowCount.value === 0 || columnIds.length === 0) return;
    const start = Math.max(0, first);
    const end = Math.min(rowCount.value - 1, last);
    const limit = end - start + 1;
    const key = `${generation}:${start}:${limit}:${columnIds.join(',')}`;
    if (key === lastRequestedKey) return;
    lastRequestedKey = key;

    const currentGeneration = generation;
    requestCount += 1;
    void options.source.value
      .readWindow({
        ...buildQuery(),
        columnIds,
        window: { kind: 'range', start, limit },
      })
      .then(page => {
        if (currentGeneration !== generation) return;
        for (let offset = 0; offset < page.rows.length; offset += 1) {
          rowsByIndex.set(page.start + offset, page.rows[offset]);
        }
        // 避免无预取基线阶段无限堆积内存：仅保留当前窗口附近的行。
        if (rowsByIndex.size > 4000) {
          for (const index of rowsByIndex.keys()) {
            if (index < start - 500 || index > end + 500) {
              rowsByIndex.delete(index);
            }
          }
        }
        triggerRef(revision);
      });
  }

  function getRow(index: number): BaseWindowRow | undefined {
    return rowsByIndex.get(index);
  }

  function isRangeLoaded(first: number, last: number): boolean {
    if (rowCount.value === 0) return true;
    if (last < first) return false;
    const clampedEnd = Math.min(rowCount.value - 1, last);
    for (let index = Math.max(0, first); index <= clampedEnd; index += 1) {
      if (!rowsByIndex.has(index)) return false;
    }
    return true;
  }

  function getRequestCount(): number {
    return requestCount;
  }

  resubscribe();
  void refreshCount();

  onScopeDispose(() => {
    generation += 1;
    if (unsubscribe) {
      unsubscribe();
      unsubscribe = null;
    }
  });

  return {
    rowCount,
    revision,
    reset,
    ensureRange,
    getRow,
    isRangeLoaded,
    getRequestCount,
  };
}

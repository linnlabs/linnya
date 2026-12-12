import {
  DEFAULT_MAX_CACHED_BLOCKS,
  DEFAULT_MAX_CACHED_CELLS,
  RowWindowCache,
  type RowWindowCacheStats,
} from './rowWindowCache';

export const emptyGroupCacheStats = () => ({
  cachedBlocks: 0,
  cachedCells: 0,
  viewportRequests: 0,
  prefetchRequests: 0,
  totalRequests: 0,
  mergedHits: 0,
  droppedStaleResponses: 0,
  evictedBlocks: 0,
});

function addRequestStats(sum: ReturnType<typeof emptyGroupCacheStats>, stats: RowWindowCacheStats) {
  sum.viewportRequests += stats.viewportRequests;
  sum.prefetchRequests += stats.prefetchRequests;
  sum.totalRequests += stats.totalRequests;
  sum.mergedHits += stats.mergedHits;
  sum.droppedStaleResponses += stats.droppedStaleResponses;
  sum.evictedBlocks += stats.evictedBlocks;
}

/** 每个组独立分页，但整张视图共用一份预算。保留最近访问的离屏组供回滚。 */
export class GroupRowWindowCaches {
  private readonly caches = new Map<string, RowWindowCache>();
  private readonly retired = emptyGroupCacheStats();
  readonly visible = new Set<string>();

  get(key: string) {
    return this.caches.get(key);
  }
  values() {
    return this.caches.values();
  }
  touch(key: string, cache: RowWindowCache) {
    this.visible.add(key);
    this.caches.delete(key);
    this.caches.set(key, cache);
  }

  getStats(): RowWindowCacheStats {
    const sum = { ...this.retired };
    for (const cache of this.values()) {
      const stats = cache.getStats();
      sum.cachedBlocks += stats.cachedBlocks;
      sum.cachedCells += stats.cachedCells;
      addRequestStats(sum, stats);
    }
    return sum;
  }

  trim() {
    const total = this.getStats();
    let blocks = total.cachedBlocks,
      cells = total.cachedCells;
    for (const [key, cache] of this.caches) {
      if (
        blocks <= DEFAULT_MAX_CACHED_BLOCKS &&
        cells <= DEFAULT_MAX_CACHED_CELLS &&
        this.caches.size <= DEFAULT_MAX_CACHED_BLOCKS
      )
        break;
      // 渲染区本身必须完整，即使一个极宽视口暂时超过预算。
      if (this.visible.has(key)) continue;
      const stats = cache.getStats();
      blocks -= stats.cachedBlocks;
      cells -= stats.cachedCells;
      addRequestStats(this.retired, stats);
      this.retired.evictedBlocks += stats.cachedBlocks;
      this.caches.delete(key);
      cache.dispose();
    }
  }
}

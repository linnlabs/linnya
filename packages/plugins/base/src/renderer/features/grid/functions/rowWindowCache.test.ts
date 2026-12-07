import type {
  BaseRowChange,
  BaseRowQuery,
  BaseRowWindow,
  BaseRowWindowRequest,
  BaseRowWindowSource,
  BaseWindowRow,
} from '@plugin/base/shared';
import { describe, expect, it } from 'vitest';
import { RowWindowCache, planWindowBlocks } from './rowWindowCache';

interface DeferredWindowRequest {
  readonly request: BaseRowWindowRequest;
  resolve(page?: BaseRowWindow): void;
  reject(error?: unknown): void;
}

function createControlledSource(totalRows: number, tag = 'v1') {
  const pending: DeferredWindowRequest[] = [];
  const listeners = new Set<(change: BaseRowChange) => void>();
  let currentTag = tag;

  function makePage(request: BaseRowWindowRequest): BaseRowWindow {
    const start =
      request.window.kind === 'range'
        ? Math.min(totalRows, request.window.start)
        : Number(request.window.after.split(':')[1]) + 1;
    const rows: BaseWindowRow[] = [];
    for (let i = start; i < Math.min(totalRows, start + request.window.limit); i += 1) {
      const cells: Record<string, string | number> = {};
      for (const columnId of request.columnIds) {
        cells[columnId] = `${currentTag}:${columnId}:${i}`;
      }
      rows.push({ rowId: `r${i}`, version: 1, cells });
    }
    const nextCursor =
      start + rows.length < totalRows ? `cur:${start + rows.length - 1}` : null;
    return { start, rows, nextCursor };
  }

  const source: BaseRowWindowSource = {
    readWindow(request) {
      return new Promise((resolve, reject) => {
        pending.push({
          request,
          resolve: custom => resolve(custom ?? makePage(request)),
          reject,
        });
      });
    },
    async count() {
      return totalRows;
    },
    async locate(_query, rowId) {
      const parsed = Number(rowId.slice(1));
      return Number.isSafeInteger(parsed) && parsed >= 0 && parsed < totalRows ? parsed : null;
    },
    subscribe(_containerId, listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    async writeCell({ rowId, columnId, expectedVersion }) {
      return { ok: true, result: { rowId, columnId, version: expectedVersion + 1 } };
    },
  };

  return {
    source,
    pending,
    setTag(nextTag: string) {
      currentTag = nextTag;
    },
    emitChange(change: BaseRowChange) {
      for (const listener of listeners) listener(change);
    },
    async flushAll() {
      while (pending.length > 0) {
        const next = pending.shift();
        next?.resolve();
        await Promise.resolve();
      }
    },
  };
}

describe('rowWindowCache', () => {
  it('plans directional prefetch blocks based on scroll direction and speed', () => {
    const downFast = planWindowBlocks({
      totalRows: 100_000,
      blockSize: 200,
      renderFirst: 1000,
      renderLast: 1030,
      direction: 1,
      scrollVelocityRows: 66,
      prefetchEnabled: true,
    });
    expect(downFast.viewportBlocks).toEqual([5]);
    expect(downFast.prefetchBlocks).toEqual([6, 7, 8, 9]);

    const upSlow = planWindowBlocks({
      totalRows: 100_000,
      blockSize: 200,
      renderFirst: 1000,
      renderLast: 1030,
      direction: -1,
      scrollVelocityRows: 5,
      prefetchEnabled: true,
    });
    expect(upSlow.viewportBlocks).toEqual([5]);
    expect(upSlow.prefetchBlocks).toEqual([4, 3]);

    const disabled = planWindowBlocks({
      totalRows: 100_000,
      blockSize: 200,
      renderFirst: 1000,
      renderLast: 1030,
      direction: 1,
      scrollVelocityRows: 66,
      prefetchEnabled: false,
    });
    expect(disabled.prefetchBlocks).toEqual([]);
  });

  it('merges concurrent requests for the same block and fetches only missing columns incrementally', async () => {
    const controlled = createControlledSource(2_000);
    const cache = new RowWindowCache({ blockSize: 200, prefetchEnabled: false });
    const query: BaseRowQuery = { containerId: 'sample', sorts: [] };
    cache.resetQuery(controlled.source, query);

    cache.syncViewport({
      totalRows: 2_000,
      visibleFirst: 0,
      visibleLast: 20,
      renderFirst: 0,
      renderLast: 28,
      columnIds: ['c0', 'c1'],
    });
    // 同一块未到货时再次同步视口，不得发出重复请求。
    cache.syncViewport({
      totalRows: 2_000,
      visibleFirst: 5,
      visibleLast: 25,
      renderFirst: 0,
      renderLast: 33,
      columnIds: ['c0', 'c1'],
    });

    expect(controlled.pending).toHaveLength(1);
    expect(cache.getStats().mergedHits).toBeGreaterThanOrEqual(1);
    await controlled.flushAll();

    expect(cache.getRow(0)?.cells).toEqual({ c0: 'v1:c0:0', c1: 'v1:c1:0' });

    // 横向滚出新列 c2，只补取缺失列并与原行合并。
    cache.syncViewport({
      totalRows: 2_000,
      visibleFirst: 5,
      visibleLast: 25,
      renderFirst: 0,
      renderLast: 33,
      columnIds: ['c0', 'c1', 'c2'],
    });
    expect(controlled.pending).toHaveLength(1);
    expect(controlled.pending[0].request.columnIds).toEqual(['c2']);
    await controlled.flushAll();

    expect(cache.getRow(0)?.cells).toEqual({ c0: 'v1:c0:0', c1: 'v1:c1:0', c2: 'v1:c2:0' });
  });

  it('enforces cache block cap while protecting current viewport blocks', async () => {
    const controlled = createControlledSource(20_000);
    const cache = new RowWindowCache({
      blockSize: 200,
      maxBlocks: 3,
      maxCells: 100_000,
      prefetchEnabled: false,
    });
    cache.resetQuery(controlled.source, { containerId: 'sample', sorts: [] });

    for (const block of [0, 1, 2, 3, 4]) {
      const start = block * 200;
      cache.syncViewport({
        totalRows: 20_000,
        visibleFirst: start,
        visibleLast: start + 20,
        renderFirst: start,
        renderLast: start + 25,
        columnIds: ['c0'],
      });
      await controlled.flushAll();
    }

    const stats = cache.getStats();
    expect(stats.cachedBlocks).toBeLessThanOrEqual(3);
    expect(stats.evictedBlocks).toBe(2);
    expect(cache.getRow(800)).toBeDefined();
    expect(cache.getRow(0)).toBeUndefined();
  });

  it('prioritizes current viewport on fast reverse and drops stale prefetch/query responses', async () => {
    const controlled = createControlledSource(100_000, 'queryA');
    const cache = new RowWindowCache({
      blockSize: 200,
      maxPrefetchInFlight: 2,
      prefetchEnabled: true,
    });
    cache.resetQuery(controlled.source, { containerId: 'sample', sorts: [] });

    // 先向下快速滚动，触发向下预取（块 11、12 等）
    cache.syncViewport({
      totalRows: 100_000,
      visibleFirst: 2000,
      visibleLast: 2020,
      renderFirst: 2000,
      renderLast: 2020,
      columnIds: ['c0'],
    });
    cache.syncViewport({
      totalRows: 100_000,
      visibleFirst: 2100,
      visibleLast: 2120,
      renderFirst: 2100,
      renderLast: 2120,
      columnIds: ['c0'],
    });
    const staleDownPrefetches = controlled.pending.filter(
      item => item.request.window.kind === 'range' && item.request.window.start >= 2200
    );
    expect(staleDownPrefetches.length).toBeGreaterThan(0);

    // 突然快速反向滚回块 8，新视口块必须立即发出，旧向下预取迟到后应被丢弃。
    cache.syncViewport({
      totalRows: 100_000,
      visibleFirst: 1600,
      visibleLast: 1620,
      renderFirst: 1600,
      renderLast: 1620,
      columnIds: ['c0'],
    });
    const hasBlock8 = controlled.pending.some(
      item => item.request.window.kind === 'range' && item.request.window.start === 1600
    );
    expect(hasBlock8).toBe(true);

    for (const stale of staleDownPrefetches) {
      stale.resolve();
      await Promise.resolve();
    }
    expect(cache.getRow(2200)).toBeUndefined();
    expect(cache.getStats().droppedStaleResponses).toBeGreaterThanOrEqual(staleDownPrefetches.length);

    // 切换排序条件后，旧查询在途响应迟到必须全部丢弃，不能以新条件名义显示。
    const oldQueryPending = [...controlled.pending];
    controlled.pending.length = 0;
    controlled.setTag('queryB');
    cache.resetQuery(controlled.source, {
      containerId: 'sample',
      sorts: [{ columnId: 'c0', direction: 'desc' }],
    });
    cache.syncViewport({
      totalRows: 100_000,
      visibleFirst: 0,
      visibleLast: 20,
      renderFirst: 0,
      renderLast: 20,
      columnIds: ['c0'],
    });

    for (const req of oldQueryPending) {
      req.resolve();
      await Promise.resolve();
    }
    expect(cache.getRow(0)).toBeUndefined();

    await controlled.flushAll();
    expect(cache.getRow(0)?.cells.c0).toBe('queryB:c0:0');
  });

  it('dramatically reduces missing-row frames during fast scrolling when prefetch is enabled', async () => {
    async function simulateFastScroll(prefetchEnabled: boolean): Promise<number> {
      const controlled = createControlledSource(100_000);
      const cache = new RowWindowCache({
        blockSize: 200,
        maxBlocks: 60,
        maxPrefetchInFlight: 3,
        prefetchEnabled,
      });
      cache.resetQuery(controlled.source, { containerId: 'sample', sorts: [] });

      // 模拟每个请求延迟 1 帧到达，每帧快滚 66 行，持续 60 帧。
      let blankFrames = 0;
      let queuedFromPrevFrame: DeferredWindowRequest[] = [];

      for (let frame = 0; frame < 60; frame += 1) {
        // 上一帧发出的请求在本帧到达
        const arriving = queuedFromPrevFrame;
        queuedFromPrevFrame = [];
        for (const req of arriving) {
          req.resolve();
        }
        await Promise.resolve();

        const first = frame * 66;
        const last = first + 22;
        cache.syncViewport({
          totalRows: 100_000,
          visibleFirst: first,
          visibleLast: last,
          renderFirst: Math.max(0, first - 8),
          renderLast: last + 8,
          columnIds: ['c0'],
        });
        if (!cache.isRangeLoaded(first, last, ['c0'])) {
          blankFrames += 1;
        }
        queuedFromPrevFrame = controlled.pending.splice(0, controlled.pending.length);
      }

      return blankFrames;
    }

    const withoutPrefetch = await simulateFastScroll(false);
    const withPrefetch = await simulateFastScroll(true);

    expect(withoutPrefetch).toBeGreaterThan(10);
    expect(withPrefetch).toBeLessThan(withoutPrefetch / 2);
  });

  it('forwards query.filter to readWindow and invalidates blocks on row change when filtered', async () => {
    const controlled = createControlledSource(1000);
    const cache = new RowWindowCache({ blockSize: 200, prefetchEnabled: false });
    const filter = {
      match: 'all' as const,
      conditions: [{ field: 'c2', op: 'eq' as const, value: '分组 4' }],
    };
    cache.resetQuery(controlled.source, { containerId: 'sample', filter, sorts: [] });
    cache.syncViewport({
      totalRows: 100,
      visibleFirst: 0,
      visibleLast: 10,
      renderFirst: 0,
      renderLast: 15,
      columnIds: ['c0', 'c2'],
    });

    expect(controlled.pending).toHaveLength(1);
    expect(controlled.pending[0].request.filter).toEqual(filter);
    controlled.pending[0].resolve();
    await Promise.resolve();
    expect(cache.getRow(0)?.rowId).toBe('r0');

    // 筛选视图下任意行变更可能改变匹配集合，应触发全块失效并按同一筛选重取。
    cache.handleRowChange({ containerId: 'sample', rowId: 'r999', version: 2 });
    expect(cache.getRow(0)).toBeUndefined();
    expect(controlled.pending).toHaveLength(2);
    expect(controlled.pending[1].request.filter).toEqual(filter);
  });

  it('preserves and merges host presentation across column projection and confirmed cell writes', async () => {
    const source: BaseRowWindowSource = {
      async readWindow(req) {
        const start = req.window.kind === 'range' ? req.window.start : 0;
        const cells: Record<string, string> = {};
        const presentation: Record<string, { readonly text: string; readonly sortKey: string | null }> = {};
        for (const col of req.columnIds) {
          cells[col] = `${col}:${start}`;
          if (col === 'c9') {
            presentation.c9 = { text: '人物 · 顾清川（已移入回收站）', sortKey: null };
          }
          if (col === 'c11') {
            presentation.c11 = { text: '每天 09:00', sortKey: null };
          }
        }
        return {
          start,
          rows: [{ rowId: 'r0', version: 1, cells, presentation }],
          nextCursor: null,
        };
      },
      async count() {
        return 1;
      },
      async locate() {
        return 0;
      },
      subscribe() {
        return () => {};
      },
      async writeCell() {
        return { ok: false, code: 'not_found', message: 'stub' };
      },
    };

    const cache = new RowWindowCache({ blockSize: 50, prefetchEnabled: false });
    cache.resetQuery(source, { containerId: 'sample', sorts: [] });
    cache.syncViewport({
      totalRows: 1,
      visibleFirst: 0,
      visibleLast: 0,
      renderFirst: 0,
      renderLast: 0,
      columnIds: ['c0', 'c9'],
    });
    await Promise.resolve();
    await Promise.resolve();
    expect(cache.getRow(0)?.presentation?.c9?.text).toBe('人物 · 顾清川（已移入回收站）');

    // 横向增量补取 c11 时应保留 c9 并合入 c11 的 presentation。
    cache.syncViewport({
      totalRows: 1,
      visibleFirst: 0,
      visibleLast: 0,
      renderFirst: 0,
      renderLast: 0,
      columnIds: ['c0', 'c9', 'c11'],
    });
    await Promise.resolve();
    await Promise.resolve();
    expect(cache.getRow(0)?.presentation?.c9?.text).toBe('人物 · 顾清川（已移入回收站）');
    expect(cache.getRow(0)?.presentation?.c11?.text).toBe('每天 09:00');

    // 本地修改 c0 不得清掉其他列的 presentation，修改 c11 则清掉 c11 的旧展示缓存等待重取。
    cache.applyConfirmedCellWrite('r0', 'c0', '新标题', 2);
    expect(cache.getRow(0)?.presentation?.c9?.text).toBe('人物 · 顾清川（已移入回收站）');
    expect(cache.getRow(0)?.presentation?.c11?.text).toBe('每天 09:00');

    cache.applyConfirmedCellWrite('r0', 'c11', null, 3);
    expect(cache.getRow(0)?.presentation?.c9?.text).toBe('人物 · 顾清川（已移入回收站）');
    expect(cache.getRow(0)?.presentation?.c11).toBeUndefined();
  });

  it('invalidates cached blocks on row change for new BaseFilter tree and grouped queries', async () => {
    const controlled = createControlledSource(100);
    const cache = new RowWindowCache({ blockSize: 50, prefetchEnabled: false });
    const filter = {
      kind: 'all' as const,
      terms: [{ kind: 'equals' as const, fieldId: 'c2', value: '分组 2' }],
    };
    cache.resetQuery(controlled.source, { containerId: 'sample', filter, sorts: [] });
    cache.syncViewport({
      totalRows: 20,
      visibleFirst: 0,
      visibleLast: 5,
      renderFirst: 0,
      renderLast: 10,
      columnIds: ['c0', 'c2'],
    });
    controlled.pending[0].resolve();
    await Promise.resolve();
    expect(cache.getRow(0)?.rowId).toBe('r0');

    cache.handleRowChange({ containerId: 'sample', rowId: 'r99', version: 2 });
    expect(cache.getRow(0)).toBeUndefined();
    expect(controlled.pending).toHaveLength(2);
    expect(controlled.pending[1].request.filter).toEqual(filter);
  });

  it('merges per-cell sources across incremental column fetches and updates local writes to user', async () => {
    const genSource = {
      kind: 'generation' as const,
      modelId: 'm1',
      batchId: 'b1',
      settingsRevision: 1,
      inputRevision: 1,
    };
    const source: BaseRowWindowSource = {
      async readWindow(req) {
        const cols = new Set(req.columnIds);
        const cells: Record<string, string | number> = {};
        const sources: Record<string, { kind: 'run'; runId: string } | typeof genSource | null> =
          {};
        if (cols.has('c0')) {
          cells.c0 = '标题';
          sources.c0 = { kind: 'run', runId: 'run_1' };
        }
        if (cols.has('c1')) {
          cells.c1 = 42;
          sources.c1 = genSource;
        }
        return {
          start: 0,
          nextCursor: null,
          rows: [{ rowId: 'r0', version: 1, cells, sources }],
        };
      },
      async count() {
        return 1;
      },
      async locate() {
        return 0;
      },
      subscribe() {
        return () => {};
      },
      async writeCell() {
        return { ok: false, code: 'not_found', message: 'stub' };
      },
    };

    const cache = new RowWindowCache({ blockSize: 50, prefetchEnabled: false });
    cache.resetQuery(source, { containerId: 'sample', sorts: [] });
    cache.syncViewport({
      totalRows: 1,
      visibleFirst: 0,
      visibleLast: 0,
      renderFirst: 0,
      renderLast: 0,
      columnIds: ['c0'],
    });
    await Promise.resolve();
    await Promise.resolve();
    expect(cache.getRow(0)?.sources?.c0).toEqual({ kind: 'run', runId: 'run_1' });

    cache.syncViewport({
      totalRows: 1,
      visibleFirst: 0,
      visibleLast: 0,
      renderFirst: 0,
      renderLast: 0,
      columnIds: ['c0', 'c1'],
    });
    await Promise.resolve();
    await Promise.resolve();
    expect(cache.getRow(0)?.sources?.c0).toEqual({ kind: 'run', runId: 'run_1' });
    expect(cache.getRow(0)?.sources?.c1).toEqual(genSource);

    cache.applyConfirmedCellWrite('r0', 'c0', '人工改写', 2);
    expect(cache.getRow(0)?.sources?.c0).toEqual({ kind: 'user' });
    expect(cache.getRow(0)?.sources?.c1).toEqual(genSource);
  });
});

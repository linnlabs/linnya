import type { SemanticRecordCellSource } from '@plugin/backend/semanticRecords';
import type { JsonValue } from '@app/schemas';
import type {
  BaseRowChange,
  BaseRowQuery,
  BaseRowWindow,
  BaseRowWindowSource,
  BaseWindowRow,
} from '@plugin/base/shared';

export const DEFAULT_BLOCK_SIZE = 200;
export const DEFAULT_MAX_CACHED_BLOCKS = 60;
export const DEFAULT_MAX_CACHED_CELLS = 240_000;
export const DEFAULT_MAX_PREFETCH_IN_FLIGHT = 3;

export type ScrollDirection = -1 | 0 | 1;

export interface WindowBlockPlanInput {
  readonly totalRows: number;
  readonly blockSize: number;
  readonly renderFirst: number;
  readonly renderLast: number;
  readonly direction: ScrollDirection;
  readonly scrollVelocityRows: number;
  readonly prefetchEnabled: boolean;
}

export interface WindowBlockPlan {
  readonly viewportBlocks: readonly number[];
  readonly prefetchBlocks: readonly number[];
}

export interface RowWindowCacheOptions {
  readonly blockSize?: number;
  readonly maxBlocks?: number;
  readonly maxCells?: number;
  readonly maxPrefetchInFlight?: number;
  readonly prefetchEnabled?: boolean;
  readonly onUpdate?: () => void;
}

export interface RowWindowCacheStats {
  readonly cachedBlocks: number;
  readonly cachedCells: number;
  readonly viewportRequests: number;
  readonly prefetchRequests: number;
  readonly totalRequests: number;
  readonly mergedHits: number;
  readonly droppedStaleResponses: number;
  readonly evictedBlocks: number;
}

export interface ViewportDemand {
  readonly totalRows: number;
  readonly visibleFirst: number;
  readonly visibleLast: number;
  readonly renderFirst: number;
  readonly renderLast: number;
  readonly columnIds: readonly string[];
}

interface MutableCachedRow {
  rowId: string;
  version: number;
  cells: Partial<Record<string, JsonValue>>;
  sources?: Record<string, SemanticRecordCellSource | null>;
  inTrash?: boolean;
  presentation?: Record<string, { readonly text: string; readonly sortKey: string | number | null }>;
}

function cloneCachedRow(row: BaseWindowRow): MutableCachedRow {
  return {
    rowId: row.rowId,
    version: row.version,
    cells: { ...row.cells },
    ...(row.sources ? { sources: { ...row.sources } } : {}),
    ...(row.inTrash !== undefined ? { inTrash: row.inTrash } : {}),
    ...(row.presentation ? { presentation: { ...row.presentation } } : {}),
  };
}

interface CachedBlock {
  readonly blockIndex: number;
  readonly start: number;
  readonly rows: MutableCachedRow[];
  readonly loadedColumns: Set<string>;
  nextCursor: string | null;
  cellCount: number;
}

interface InFlightRequest {
  readonly blockIndex: number;
  readonly columns: Set<string>;
  readonly priority: 'viewport' | 'prefetch';
  readonly generation: number;
  readonly prefetchEpoch: number;
}

interface QueuedPrefetchItem {
  readonly blockIndex: number;
  readonly columnIds: readonly string[];
}

function hasActiveFilter(filter: BaseRowQuery['filter']): boolean {
  if (!filter) return false;
  if ('conditions' in filter) return filter.conditions.length > 0;
  return filter.terms.length > 0;
}

/**
 * 纯规划函数：把当前渲染行范围拆成必取的视口块，并按滚动方向与速率规划由近到远的预取块。
 */
export function planWindowBlocks(input: WindowBlockPlanInput): WindowBlockPlan {
  const { totalRows, blockSize, renderFirst, renderLast, direction, scrollVelocityRows, prefetchEnabled } =
    input;
  if (totalRows <= 0 || blockSize <= 0 || renderLast < renderFirst) {
    return { viewportBlocks: [], prefetchBlocks: [] };
  }

  const maxBlock = Math.floor((totalRows - 1) / blockSize);
  const firstBlock = Math.max(0, Math.min(maxBlock, Math.floor(renderFirst / blockSize)));
  const lastBlock = Math.max(firstBlock, Math.min(maxBlock, Math.floor(renderLast / blockSize)));

  const viewportBlocks: number[] = [];
  for (let block = firstBlock; block <= lastBlock; block += 1) {
    viewportBlocks.push(block);
  }

  if (!prefetchEnabled) {
    return { viewportBlocks, prefetchBlocks: [] };
  }

  const prefetchBlocks: number[] = [];
  if (direction === 0) {
    if (lastBlock + 1 <= maxBlock) prefetchBlocks.push(lastBlock + 1);
    return { viewportBlocks, prefetchBlocks };
  }

  // 快滚每帧可能跨过数十行；根据瞬时滚动步长动态扩大提前量，避免慢滚过度取数、快滚断档空白。
  const aheadCount = scrollVelocityRows >= 40 ? 4 : scrollVelocityRows >= 15 ? 3 : 2;
  if (direction > 0) {
    for (let step = 1; step <= aheadCount; step += 1) {
      const candidate = lastBlock + step;
      if (candidate > maxBlock) break;
      prefetchBlocks.push(candidate);
    }
  } else {
    for (let step = 1; step <= aheadCount; step += 1) {
      const candidate = firstBlock - step;
      if (candidate < 0) break;
      prefetchBlocks.push(candidate);
    }
  }

  return { viewportBlocks, prefetchBlocks };
}

/**
 * 分块窗口缓存与按滚动方向预取引擎（无框架依赖，可脱离 DOM 独立测试）：
 * - 按块取数，同块同列合并在途请求；
 * - 限制缓存块数与估算单元格总数，淘汰时保护当前视口；
 * - 快速反向或远跳时清空旧方向预取、优先当前视口；
 * - 换条件递增世代，迟到的旧结果全部丢弃。
 */
export class RowWindowCache {
  private readonly blockSize: number;
  private readonly maxBlocks: number;
  private readonly maxCells: number;
  private readonly maxPrefetchInFlight: number;
  private prefetchEnabled: boolean;
  private readonly onUpdate?: () => void;

  private source: BaseRowWindowSource | null = null;
  private query: BaseRowQuery | null = null;
  private generation = 0;
  private prefetchEpoch = 0;

  private readonly blocks = new Map<number, CachedBlock>();
  private readonly rowLocationById = new Map<string, { readonly blockIndex: number; readonly offset: number }>();
  private readonly inFlightByBlock = new Map<number, InFlightRequest[]>();
  private readonly prefetchQueue: QueuedPrefetchItem[] = [];
  private prefetchInFlightCount = 0;

  private totalCachedCells = 0;
  private lastVisibleFirst: number | null = null;
  private direction: ScrollDirection = 0;
  private scrollVelocityRows = 0;
  private protectedFirstBlock = 0;
  private protectedLastBlock = -1;
  private lastDemand: ViewportDemand | null = null;

  private viewportRequests = 0;
  private prefetchRequests = 0;
  private mergedHits = 0;
  private droppedStaleResponses = 0;
  private evictedBlocks = 0;

  constructor(options: RowWindowCacheOptions = {}) {
    this.blockSize = Math.max(1, Math.floor(options.blockSize ?? DEFAULT_BLOCK_SIZE));
    this.maxBlocks = Math.max(2, Math.floor(options.maxBlocks ?? DEFAULT_MAX_CACHED_BLOCKS));
    this.maxCells = Math.max(this.blockSize * 4, Math.floor(options.maxCells ?? DEFAULT_MAX_CACHED_CELLS));
    this.maxPrefetchInFlight = Math.max(
      1,
      Math.floor(options.maxPrefetchInFlight ?? DEFAULT_MAX_PREFETCH_IN_FLIGHT)
    );
    this.prefetchEnabled = options.prefetchEnabled ?? true;
    this.onUpdate = options.onUpdate;
  }

  setPrefetchEnabled(enabled: boolean): void {
    this.prefetchEnabled = enabled;
    if (!enabled) {
      this.prefetchQueue.length = 0;
      this.prefetchEpoch += 1;
    }
  }

  /**
   * 切换数据源、容器或排序条件时调用：立即清空缓存并推进世代，拒绝旧批次迟到结果。
   */
  resetQuery(source: BaseRowWindowSource, query: BaseRowQuery): void {
    this.source = source;
    this.query = query;
    this.generation += 1;
    this.prefetchEpoch += 1;
    this.blocks.clear();
    this.rowLocationById.clear();
    this.inFlightByBlock.clear();
    this.prefetchQueue.length = 0;
    this.prefetchInFlightCount = 0;
    this.totalCachedCells = 0;
    this.lastVisibleFirst = null;
    this.direction = 0;
    this.scrollVelocityRows = 0;
    this.protectedFirstBlock = 0;
    this.protectedLastBlock = -1;
    this.lastDemand = null;
    this.onUpdate?.();
  }

  dispose(): void {
    this.generation += 1;
    this.prefetchEpoch += 1;
    this.blocks.clear();
    this.rowLocationById.clear();
    this.inFlightByBlock.clear();
    this.prefetchQueue.length = 0;
    this.prefetchInFlightCount = 0;
    this.totalCachedCells = 0;
    this.source = null;
    this.query = null;
  }

  syncViewport(demand: ViewportDemand): void {
    if (!this.source || !this.query) return;
    if (demand.totalRows <= 0 || demand.columnIds.length === 0 || demand.renderLast < demand.renderFirst) {
      this.protectedFirstBlock = 0;
      this.protectedLastBlock = -1;
      return;
    }

    const previousDirection = this.direction;
    let jumpedFar = false;
    if (this.lastVisibleFirst !== null) {
      const delta = demand.visibleFirst - this.lastVisibleFirst;
      if (delta !== 0) {
        this.direction = delta > 0 ? 1 : -1;
        const absDelta = Math.abs(delta);
        jumpedFar = absDelta > this.blockSize * 2;
        this.scrollVelocityRows = jumpedFar
          ? absDelta
          : Math.round(this.scrollVelocityRows * 0.4 + absDelta * 0.6);
      }
    }
    this.lastVisibleFirst = demand.visibleFirst;
    this.lastDemand = demand;

    const reversedDirection =
      previousDirection !== 0 && this.direction !== 0 && previousDirection !== this.direction;
    if (reversedDirection || jumpedFar) {
      // 快速反向或远跳时立刻清掉旧方向的待发预取，并标记旧在途预取过期，优先服务当前视口。
      this.prefetchQueue.length = 0;
      this.prefetchEpoch += 1;
    }

    const plan = planWindowBlocks({
      totalRows: demand.totalRows,
      blockSize: this.blockSize,
      renderFirst: demand.renderFirst,
      renderLast: demand.renderLast,
      direction: this.direction,
      scrollVelocityRows: this.scrollVelocityRows,
      prefetchEnabled: this.prefetchEnabled,
    });

    if (plan.viewportBlocks.length > 0) {
      this.protectedFirstBlock = plan.viewportBlocks[0];
      this.protectedLastBlock = plan.viewportBlocks[plan.viewportBlocks.length - 1];
    }

    // 1. 当前视口块最高优先级立即发出，不受后台预取并发上限约束。
    for (const blockIndex of plan.viewportBlocks) {
      this.touchBlock(blockIndex);
      this.removeQueuedPrefetch(blockIndex);
      this.dispatchBlockIfNeeded(blockIndex, demand.columnIds, 'viewport');
    }

    // 2. 用最新方向的预取规划替换待发队列，再按并发上限派发。
    this.prefetchQueue.length = 0;
    for (const blockIndex of plan.prefetchBlocks) {
      const missing = this.computeMissingColumns(blockIndex, demand.columnIds);
      if (missing.length > 0) {
        this.prefetchQueue.push({ blockIndex, columnIds: demand.columnIds });
      }
    }
    this.pumpPrefetchQueue();
  }

  getRow(rowIndex: number): BaseWindowRow | undefined {
    if (rowIndex < 0) return undefined;
    const blockIndex = Math.floor(rowIndex / this.blockSize);
    const block = this.blocks.get(blockIndex);
    if (!block) return undefined;
    const offset = rowIndex - block.start;
    if (offset < 0 || offset >= block.rows.length) return undefined;
    return block.rows[offset];
  }

  isRangeLoaded(first: number, last: number, requiredColumnIds?: readonly string[]): boolean {
    if (last < first) return true;
    const clampedFirst = Math.max(0, first);
    const firstBlock = Math.floor(clampedFirst / this.blockSize);
    const lastBlock = Math.floor(last / this.blockSize);

    for (let blockIndex = firstBlock; blockIndex <= lastBlock; blockIndex += 1) {
      const block = this.blocks.get(blockIndex);
      if (!block) return false;
      if (requiredColumnIds) {
        for (const columnId of requiredColumnIds) {
          if (!block.loadedColumns.has(columnId)) return false;
        }
      }
    }
    return this.getRow(clampedFirst) !== undefined && this.getRow(last) !== undefined;
  }

  /**
   * 本地单格写入收到确认回执后立即同步缓存，避免同一行闪回旧值或重取闪白。
   */
  applyConfirmedCellWrite(rowId: string, columnId: string, value: JsonValue, version: number): boolean {
    const location = this.rowLocationById.get(rowId);
    if (!location) return false;
    const block = this.blocks.get(location.blockIndex);
    if (!block) return false;
    const existing = block.rows[location.offset];
    if (!existing || existing.rowId !== rowId) return false;

    const updatedCells: Partial<Record<string, JsonValue>> = { ...existing.cells, [columnId]: value };
    let nextPresentation: MutableCachedRow['presentation'];
    if (existing.presentation) {
      const rest: Record<string, { readonly text: string; readonly sortKey: string | number | null }> = {};
      for (const [key, entry] of Object.entries(existing.presentation)) {
        if (key !== columnId) rest[key] = entry;
      }
      if (Object.keys(rest).length > 0) nextPresentation = rest;
    }
    const updatedSources = existing.sources
      ? { ...existing.sources, [columnId]: { kind: 'user' as const } }
      : undefined;
    block.rows[location.offset] = {
      rowId: existing.rowId,
      version,
      cells: updatedCells,
      ...(updatedSources ? { sources: updatedSources } : {}),
      ...(existing.inTrash !== undefined ? { inTrash: existing.inTrash } : {}),
      ...(nextPresentation ? { presentation: nextPresentation } : {}),
    };
    block.loadedColumns.add(columnId);
    this.onUpdate?.();
    return true;
  }

  /**
   * 收到数据源变更通知后使受影响缓存失效并重取当前视口。
   * 显式排序下整表顺序可能变化，因此整批失效；手动顺序下只失效命中的块，若版本已由本端回执更新则跳过无意义重取。
   */
  handleRowChange(change: BaseRowChange): void {
    if (!this.query || change.containerId !== this.query.containerId) return;

    const location = this.rowLocationById.get(change.rowId);
    const hasDynamicView =
      this.query.sorts.length > 0 ||
      Boolean(this.query.group) ||
      hasActiveFilter(this.query.filter);

    if (!hasDynamicView && location) {
      const block = this.blocks.get(location.blockIndex);
      const row = block?.rows[location.offset];
      if (row && row.rowId === change.rowId && row.version >= change.version) {
        return;
      }
      if (block) {
        this.deleteBlock(location.blockIndex);
      }
      if (this.lastDemand) {
        this.syncViewport(this.lastDemand);
      }
      this.onUpdate?.();
      return;
    }

    if (hasDynamicView) {
      // 排序或筛选视图下字段变化可能改变行位置、可见性与游标，递增世代使全部旧块与旧游标失效。
      this.generation += 1;
      this.prefetchEpoch += 1;
      this.blocks.clear();
      this.rowLocationById.clear();
      this.inFlightByBlock.clear();
      this.prefetchQueue.length = 0;
      this.prefetchInFlightCount = 0;
      this.totalCachedCells = 0;
      if (this.lastDemand) {
        this.syncViewport(this.lastDemand);
      }
      this.onUpdate?.();
      return;
    }

    // 手动顺序下未命中缓存行时，仅刷新当前视口内可能受新增/删除影响的边界块。
    if (this.lastDemand) {
      this.syncViewport(this.lastDemand);
    }
  }

  getStats(): RowWindowCacheStats {
    return {
      cachedBlocks: this.blocks.size,
      cachedCells: this.totalCachedCells,
      viewportRequests: this.viewportRequests,
      prefetchRequests: this.prefetchRequests,
      totalRequests: this.viewportRequests + this.prefetchRequests,
      mergedHits: this.mergedHits,
      droppedStaleResponses: this.droppedStaleResponses,
      evictedBlocks: this.evictedBlocks,
    };
  }

  private touchBlock(blockIndex: number): void {
    const existing = this.blocks.get(blockIndex);
    if (!existing) return;
    this.blocks.delete(blockIndex);
    this.blocks.set(blockIndex, existing);
  }

  private computeMissingColumns(blockIndex: number, columnIds: readonly string[]): string[] {
    const cached = this.blocks.get(blockIndex);
    const inFlightList = this.inFlightByBlock.get(blockIndex);
    const missing: string[] = [];
    let skippedByInFlight = false;

    for (const columnId of columnIds) {
      if (cached?.loadedColumns.has(columnId)) continue;
      const coveredByInFlight = inFlightList?.some(req => req.columns.has(columnId)) ?? false;
      if (coveredByInFlight) {
        skippedByInFlight = true;
        continue;
      }
      missing.push(columnId);
    }

    if (missing.length === 0 && skippedByInFlight) {
      this.mergedHits += 1;
    }
    return missing;
  }

  private removeQueuedPrefetch(blockIndex: number): void {
    for (let i = this.prefetchQueue.length - 1; i >= 0; i -= 1) {
      if (this.prefetchQueue[i].blockIndex === blockIndex) {
        this.prefetchQueue.splice(i, 1);
      }
    }
  }

  private pumpPrefetchQueue(): void {
    if (!this.prefetchEnabled) return;
    while (this.prefetchInFlightCount < this.maxPrefetchInFlight && this.prefetchQueue.length > 0) {
      const next = this.prefetchQueue.shift();
      if (!next) break;
      this.dispatchBlockIfNeeded(next.blockIndex, next.columnIds, 'prefetch');
    }
  }

  private dispatchBlockIfNeeded(
    blockIndex: number,
    requestedColumnIds: readonly string[],
    priority: 'viewport' | 'prefetch'
  ): void {
    const source = this.source;
    const query = this.query;
    if (!source || !query) return;

    const missingColumns = this.computeMissingColumns(blockIndex, requestedColumnIds);
    if (missingColumns.length === 0) return;

    const reqGeneration = this.generation;
    const reqPrefetchEpoch = this.prefetchEpoch;
    const inFlightRecord: InFlightRequest = {
      blockIndex,
      columns: new Set(missingColumns),
      priority,
      generation: reqGeneration,
      prefetchEpoch: reqPrefetchEpoch,
    };

    const existingList = this.inFlightByBlock.get(blockIndex);
    if (existingList) {
      existingList.push(inFlightRecord);
    } else {
      this.inFlightByBlock.set(blockIndex, [inFlightRecord]);
    }

    if (priority === 'viewport') {
      this.viewportRequests += 1;
    } else {
      this.prefetchRequests += 1;
      this.prefetchInFlightCount += 1;
    }

    const start = blockIndex * this.blockSize;
    const prevBlock = blockIndex > 0 ? this.blocks.get(blockIndex - 1) : undefined;
    // 仅在顺序向后首次整块读取且上一块携带有效游标时复用游标，避免远跳或局部补列破坏边界。
    const canUseCursor =
      !this.blocks.has(blockIndex) &&
      prevBlock !== undefined &&
      prevBlock.start + prevBlock.rows.length === start &&
      prevBlock.nextCursor !== null;

    const windowSpec = canUseCursor && prevBlock?.nextCursor
      ? ({ kind: 'cursor', after: prevBlock.nextCursor, limit: this.blockSize } as const)
      : ({ kind: 'range', start, limit: this.blockSize } as const);

    void source
      .readWindow({
        containerId: query.containerId,
        ...(query.filter ? { filter: query.filter } : {}),
        ...(query.group ? { group: query.group } : {}),
        sorts: query.sorts,
        columnIds: missingColumns,
        window: windowSpec,
      })
      .then(
        page => {
          this.finishInFlight(inFlightRecord);
          this.acceptWindowResponse(inFlightRecord, missingColumns, page);
          if (priority === 'prefetch') this.pumpPrefetchQueue();
        },
        () => {
          this.finishInFlight(inFlightRecord);
          if (priority === 'prefetch') this.pumpPrefetchQueue();
        }
      );
  }

  private finishInFlight(record: InFlightRequest): void {
    if (record.priority === 'prefetch' && record.generation === this.generation) {
      this.prefetchInFlightCount = Math.max(0, this.prefetchInFlightCount - 1);
    }
    const list = this.inFlightByBlock.get(record.blockIndex);
    if (!list) return;
    const idx = list.indexOf(record);
    if (idx >= 0) list.splice(idx, 1);
    if (list.length === 0) {
      this.inFlightByBlock.delete(record.blockIndex);
    }
  }

  private acceptWindowResponse(
    record: InFlightRequest,
    fetchedColumns: readonly string[],
    page: BaseRowWindow
  ): void {
    // 换条件或重置后迟到的旧批次结果必须全部丢弃，防止旧查询数据污染新视图。
    if (record.generation !== this.generation) {
      this.droppedStaleResponses += 1;
      return;
    }

    // 快速反向/远跳后迟到的旧方向预取结果若已不在当前保护视口内，直接丢弃以免挤掉有效缓存。
    const inProtectedViewport =
      record.blockIndex >= this.protectedFirstBlock && record.blockIndex <= this.protectedLastBlock;
    if (record.priority === 'prefetch' && record.prefetchEpoch !== this.prefetchEpoch && !inProtectedViewport) {
      this.droppedStaleResponses += 1;
      return;
    }

    const existing = this.blocks.get(record.blockIndex);
    if (!existing) {
      const loadedColumns = new Set(fetchedColumns);
      const rows: MutableCachedRow[] = page.rows.map(cloneCachedRow);
      const cellCount = rows.length * loadedColumns.size;
      const block: CachedBlock = {
        blockIndex: record.blockIndex,
        start: page.start,
        rows,
        loadedColumns,
        nextCursor: page.nextCursor,
        cellCount,
      };
      this.blocks.set(record.blockIndex, block);
      this.totalCachedCells += cellCount;
      this.indexBlockRows(block);
    } else {
      // 同一块横向增量补列：按位置合并字段；若行身份或版本变化则以最新返回为准。
      const previousCellCount = existing.cellCount;
      for (const columnId of fetchedColumns) {
        existing.loadedColumns.add(columnId);
      }
      existing.nextCursor = page.nextCursor;
      for (let offset = 0; offset < page.rows.length; offset += 1) {
        const incoming = page.rows[offset];
        const prev = existing.rows[offset];
        if (!prev || prev.rowId !== incoming.rowId) {
          existing.rows[offset] = cloneCachedRow(incoming);
        } else {
          // 同行增量补列直接合入块内私有映射，避免横滚期间重复复制大对象引发 GC 尖峰。
          prev.version = incoming.version;
          Object.assign(prev.cells, incoming.cells);
          if (incoming.sources) {
            prev.sources = prev.sources
              ? { ...prev.sources, ...incoming.sources }
              : { ...incoming.sources };
          }
          if (incoming.inTrash !== undefined) prev.inTrash = incoming.inTrash;
          if (incoming.presentation) {
            prev.presentation = prev.presentation
              ? { ...prev.presentation, ...incoming.presentation }
              : { ...incoming.presentation };
          }
        }
      }
      existing.cellCount = existing.rows.length * existing.loadedColumns.size;
      this.totalCachedCells += existing.cellCount - previousCellCount;
      this.touchBlock(record.blockIndex);
      this.indexBlockRows(existing);
    }

    this.evictIfOverBudget();
    // 屏外预取块落入缓存无需惊动视图；只有落在当前保护视口内的块到货才通知界面重绘。
    if (inProtectedViewport) {
      this.onUpdate?.();
    }
  }

  private indexBlockRows(block: CachedBlock): void {
    for (let offset = 0; offset < block.rows.length; offset += 1) {
      this.rowLocationById.set(block.rows[offset].rowId, {
        blockIndex: block.blockIndex,
        offset,
      });
    }
  }

  private deleteBlock(blockIndex: number): void {
    const block = this.blocks.get(blockIndex);
    if (!block) return;
    this.blocks.delete(blockIndex);
    this.totalCachedCells = Math.max(0, this.totalCachedCells - block.cellCount);
    for (const row of block.rows) {
      const current = this.rowLocationById.get(row.rowId);
      if (current && current.blockIndex === blockIndex) {
        this.rowLocationById.delete(row.rowId);
      }
    }
  }

  private evictIfOverBudget(): void {
    while (this.blocks.size > this.maxBlocks || this.totalCachedCells > this.maxCells) {
      let victimBlockIndex: number | null = null;
      for (const blockIndex of this.blocks.keys()) {
        if (blockIndex >= this.protectedFirstBlock && blockIndex <= this.protectedLastBlock) {
          continue;
        }
        victimBlockIndex = blockIndex;
        break;
      }
      if (victimBlockIndex === null) break;
      this.deleteBlock(victimBlockIndex);
      this.evictedBlocks += 1;
    }
  }
}

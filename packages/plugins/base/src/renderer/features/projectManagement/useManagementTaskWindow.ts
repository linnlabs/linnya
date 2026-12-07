import { clamp } from '@linnya/foundation';
import type { BaseRowWindow, BaseRowWindowSource } from '@plugin/base/shared';
import {
  computed,
  onScopeDispose,
  shallowRef,
  watch,
  type ComputedRef,
  type Ref,
  type ShallowRef,
} from 'vue';
import type { ManagementWindow } from '../../../shared/features/projectManagement/messages';
import {
  DEFAULT_BLOCK_SIZE,
  DEFAULT_ROW_OVERSCAN,
  RowWindowCache,
  applyWheelLogicalDelta,
  computeArithmeticRowWindow,
  computeRowScrollGeometry,
  logicalToPhysicalScrollTop,
  normalizeWheelDeltaY,
  reconcileNativeScrollTop,
  type RowWindowCacheStats,
} from '../grid';
import {
  MANAGEMENT_DEFAULT_VIEWPORT_HEIGHT,
  MANAGEMENT_TASK_ROW_HEIGHT,
  MANAGEMENT_WINDOW_COLUMN_IDS,
  decodeWindowRowToManagementTask,
  encodeManagementTaskToWindowRow,
  tableDisplayName,
  type ManagementFilter,
  type ManagementTask,
} from './managementPresentation';

/** 后端 `op: 'window'` 合同允许的单次上限。 */
const MAX_BACKEND_WINDOW_LIMIT = 500;
/** 单页项目任务窗口默认块大小：复用网格 200 行分块，既低于后端 500 上限又利于快滚预取。 */
export const MANAGEMENT_WINDOW_BLOCK_SIZE = Math.min(DEFAULT_BLOCK_SIZE, MAX_BACKEND_WINDOW_LIMIT);

export interface PresentedManagementTaskRow {
  readonly tableId: string;
  readonly table: string;
  readonly tableLabel: string;
  readonly rowId: string;
  readonly title: string;
  readonly status: string;
  readonly assignee: string | null;
  readonly due: string | null;
  readonly note: string;
}

export interface VirtualManagementTaskSlot {
  readonly index: number;
  readonly top: number;
  readonly task: PresentedManagementTaskRow | null;
}

export interface PrimedManagementWindow {
  readonly filter: ManagementFilter;
  readonly start: number;
  readonly limit: number;
  readonly data: ManagementWindow;
}

export interface UseManagementTaskWindowOptions {
  readonly projectId: Ref<string>;
  readonly filter: Ref<ManagementFilter>;
  readonly totalRows: Ref<number>;
  readonly viewportRef: ShallowRef<HTMLDivElement | null>;
  readonly readWindow: (
    filter: ManagementFilter,
    start: number,
    limit: number
  ) => Promise<ManagementWindow>;
  readonly formatAssignee: (task: ManagementTask) => string | null;
  readonly formatDue: (due: string | null) => string | null;
  readonly onWindowTotal?: (filter: ManagementFilter, total: number) => void;
  readonly onError?: (error: unknown) => void;
  readonly blockSize?: number;
  readonly prefetchEnabled?: boolean;
}

export interface UseManagementTaskWindowResult {
  readonly physicalBodyHeight: ComputedRef<number>;
  readonly visibleSlots: ComputedRef<readonly VirtualManagementTaskSlot[]>;
  readonly visibleRange: ComputedRef<{ readonly first: number; readonly last: number }>;
  readonly logicalScrollTop: ShallowRef<number>;
  readonly onViewportScroll: () => void;
  readonly onViewportWheel: (event: WheelEvent) => void;
  readonly resetScrollToTop: () => void;
  readonly resetCache: (options?: {
    readonly keepScrollPosition?: boolean;
    readonly primed?: PrimedManagementWindow | null;
  }) => void;
  readonly isVisibleRangeLoaded: () => boolean;
  readonly getCacheStats: () => RowWindowCacheStats;
}

/**
 * 复用网格的算术虚拟滚动与 `RowWindowCache` 分块缓存，为项目管理任务列表提供视口窗口化取数与虚拟渲染：
 * - 首屏仅请求并挂载可见行加缓冲，不在前端持有整份万行数组；
 * - 滚动时按方向自动预取后续块，快滚不长时间空白；
 * - 切换筛选条件或项目时重置缓存并回到顶部，项目变更推送刷新时保持当前滚动位置。
 */
export function useManagementTaskWindow(
  options: UseManagementTaskWindowOptions
): UseManagementTaskWindowResult {
  const blockSize = Math.max(
    1,
    Math.min(MAX_BACKEND_WINDOW_LIMIT, options.blockSize ?? MANAGEMENT_WINDOW_BLOCK_SIZE)
  );
  const measuredViewportHeight = shallowRef(MANAGEMENT_DEFAULT_VIEWPORT_HEIGHT);
  const logicalScrollTop = shallowRef(0);
  const physicalScrollTop = shallowRef(0);
  const cacheRevision = shallowRef(0);

  let lastSyncedPhysicalScrollTop = 0;
  let resizeObserver: ResizeObserver | null = null;
  let primedWindow: PrimedManagementWindow | null = null;

  const cache = new RowWindowCache({
    blockSize,
    prefetchEnabled: options.prefetchEnabled ?? true,
    onUpdate: () => {
      cacheRevision.value += 1;
    },
  });

  function createWindowSource(targetFilter: ManagementFilter): BaseRowWindowSource {
    return {
      async readWindow(request): Promise<BaseRowWindow> {
        const start = request.window.kind === 'range' ? Math.max(0, request.window.start) : 0;
        const limit = Math.max(1, Math.min(MAX_BACKEND_WINDOW_LIMIT, request.window.limit));
        let data: ManagementWindow;
        if (
          primedWindow &&
          primedWindow.filter === targetFilter &&
          primedWindow.start === start &&
          primedWindow.limit === limit
        ) {
          data = primedWindow.data;
          primedWindow = null;
        } else {
          try {
            data = await options.readWindow(targetFilter, start, limit);
          } catch (err) {
            options.onError?.(err);
            throw err;
          }
        }
        options.onWindowTotal?.(targetFilter, data.total);
        return {
          start: data.start,
          rows: data.rows.map(encodeManagementTaskToWindowRow),
          nextCursor: null,
        };
      },
      async count() {
        return options.totalRows.value;
      },
      async locate() {
        return null;
      },
      subscribe() {
        return () => {};
      },
      async writeCell() {
        return { ok: false, code: 'invalid_value', message: 'Project management window is read-only.' };
      },
    };
  }

  const geometry = computed(() =>
    computeRowScrollGeometry({
      rowCount: options.totalRows.value,
      rowHeight: MANAGEMENT_TASK_ROW_HEIGHT,
      viewportHeight: measuredViewportHeight.value,
    })
  );

  const rowWindow = computed(() =>
    computeArithmeticRowWindow(
      geometry.value,
      logicalScrollTop.value,
      physicalScrollTop.value,
      DEFAULT_ROW_OVERSCAN
    )
  );

  const physicalBodyHeight = computed(() => geometry.value.physicalTotalHeight);

  const visibleRange = computed(() => ({
    first: rowWindow.value.visibleFirst,
    last: rowWindow.value.visibleLast,
  }));

  function syncViewportToCache(): void {
    const total = options.totalRows.value;
    if (total <= 0) return;
    const win = rowWindow.value;
    if (win.renderLast < win.renderFirst) return;
    cache.syncViewport({
      totalRows: total,
      visibleFirst: win.visibleFirst,
      visibleLast: win.visibleLast,
      renderFirst: win.renderFirst,
      renderLast: win.renderLast,
      columnIds: MANAGEMENT_WINDOW_COLUMN_IDS,
    });
  }

  function applyLogicalScrollTop(nextLogical: number): void {
    const el = options.viewportRef.value;
    const currentGeometry = geometry.value;
    const clampedLogical = clamp(nextLogical, 0, currentGeometry.logicalMaxScrollTop);
    logicalScrollTop.value = clampedLogical;

    const targetPhysical = logicalToPhysicalScrollTop(currentGeometry, clampedLogical);
    if (el) {
      el.scrollTop = targetPhysical;
      const actualPhysical = el.scrollTop;
      lastSyncedPhysicalScrollTop = actualPhysical;
      physicalScrollTop.value = actualPhysical;
    } else {
      lastSyncedPhysicalScrollTop = targetPhysical;
      physicalScrollTop.value = targetPhysical;
    }
  }

  function resetScrollToTop(): void {
    logicalScrollTop.value = 0;
    physicalScrollTop.value = 0;
    lastSyncedPhysicalScrollTop = 0;
    if (options.viewportRef.value) {
      options.viewportRef.value.scrollTop = 0;
    }
  }

  function resetCache(resetOptions?: {
    readonly keepScrollPosition?: boolean;
    readonly primed?: PrimedManagementWindow | null;
  }): void {
    primedWindow = resetOptions?.primed ?? null;
    if (!resetOptions?.keepScrollPosition) {
      resetScrollToTop();
    } else if (logicalScrollTop.value > geometry.value.logicalMaxScrollTop) {
      applyLogicalScrollTop(geometry.value.logicalMaxScrollTop);
    }
    const activeFilter = options.filter.value;
    cache.resetQuery(createWindowSource(activeFilter), {
      containerId: `${options.projectId.value}:${activeFilter}`,
      sorts: [],
    });
    cacheRevision.value += 1;
    syncViewportToCache();
  }

  function measureViewportElement(): void {
    const el = options.viewportRef.value;
    if (!el) return;
    const nextHeight = el.clientHeight > 0 ? el.clientHeight : MANAGEMENT_DEFAULT_VIEWPORT_HEIGHT;
    if (nextHeight !== measuredViewportHeight.value) {
      measuredViewportHeight.value = nextHeight;
    }
  }

  function onViewportScroll(): void {
    const el = options.viewportRef.value;
    if (!el) return;
    const reconciled = reconcileNativeScrollTop({
      geometry: geometry.value,
      currentLogicalScrollTop: logicalScrollTop.value,
      lastSyncedPhysicalScrollTop,
      actualPhysicalScrollTop: el.scrollTop,
    });
    logicalScrollTop.value = reconciled.logicalScrollTop;
    physicalScrollTop.value = reconciled.physicalScrollTop;
    if (reconciled.syncedFromNative) {
      lastSyncedPhysicalScrollTop = reconciled.physicalScrollTop;
    }
  }

  function onViewportWheel(event: WheelEvent): void {
    const currentGeometry = geometry.value;
    if (!currentGeometry.isScaled) return;
    if (event.ctrlKey || event.deltaY === 0) return;
    const deltaY = normalizeWheelDeltaY(
      event.deltaY,
      event.deltaMode,
      currentGeometry.rowHeight,
      currentGeometry.viewportHeight
    );
    if (deltaY === 0) return;
    event.preventDefault();
    applyLogicalScrollTop(applyWheelLogicalDelta(currentGeometry, logicalScrollTop.value, deltaY));
  }

  watch(
    () => options.viewportRef.value,
    el => {
      resizeObserver?.disconnect();
      resizeObserver = null;
      if (!el) return;
      measureViewportElement();
      if (typeof ResizeObserver !== 'undefined') {
        resizeObserver = new ResizeObserver(() => {
          measureViewportElement();
        });
        resizeObserver.observe(el);
      }
      if (logicalScrollTop.value > 0) {
        const targetPhysical = logicalToPhysicalScrollTop(geometry.value, logicalScrollTop.value);
        el.scrollTop = targetPhysical;
        lastSyncedPhysicalScrollTop = el.scrollTop;
        physicalScrollTop.value = el.scrollTop;
      }
      syncViewportToCache();
    },
    { immediate: true }
  );

  watch(
    () => [
      options.totalRows.value,
      rowWindow.value.visibleFirst,
      rowWindow.value.visibleLast,
      rowWindow.value.renderFirst,
      rowWindow.value.renderLast,
    ],
    () => {
      if (logicalScrollTop.value > geometry.value.logicalMaxScrollTop) {
        applyLogicalScrollTop(geometry.value.logicalMaxScrollTop);
      }
      syncViewportToCache();
    },
    { immediate: true }
  );

  const visibleSlots = computed<readonly VirtualManagementTaskSlot[]>(() => {
    // 订阅缓存版本，窗口块回填或失效时重新投影当前视口槽位。
    void cacheRevision.value;
    const slots: VirtualManagementTaskSlot[] = [];
    for (const item of rowWindow.value.items) {
      const cached = cache.getRow(item.index);
      if (!cached) {
        slots.push({ index: item.index, top: item.physicalTop, task: null });
        continue;
      }
      const raw = decodeWindowRowToManagementTask(cached);
      slots.push({
        index: item.index,
        top: item.physicalTop,
        task: {
          tableId: raw.tableId,
          table: raw.table,
          tableLabel: tableDisplayName(raw.table),
          rowId: raw.rowId,
          title: raw.title,
          status: raw.status,
          assignee: options.formatAssignee(raw),
          due: options.formatDue(raw.due),
          note: raw.note,
        },
      });
    }
    return slots;
  });

  function isVisibleRangeLoaded(): boolean {
    const win = rowWindow.value;
    if (options.totalRows.value <= 0 || win.visibleLast < win.visibleFirst) return true;
    return cache.isRangeLoaded(win.visibleFirst, win.visibleLast, MANAGEMENT_WINDOW_COLUMN_IDS);
  }

  function getCacheStats(): RowWindowCacheStats {
    return cache.getStats();
  }

  onScopeDispose(() => {
    resizeObserver?.disconnect();
    resizeObserver = null;
    cache.dispose();
  });

  return {
    physicalBodyHeight,
    visibleSlots,
    visibleRange,
    logicalScrollTop,
    onViewportScroll,
    onViewportWheel,
    resetScrollToTop,
    resetCache,
    isVisibleRangeLoaded,
    getCacheStats,
  };
}

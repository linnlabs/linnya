import type {
  BaseRowQuery,
  BaseRowWindowSource,
  BaseSort,
  BaseView,
  BaseWindowRow,
} from '@plugin/base/shared';
import { computed, shallowRef, watch, type ComputedRef, type Ref } from 'vue';
import {
  defaultGridMessageTranslate,
  formatGridMessage,
  type GridMessageKey,
  type GridTranslateFn,
} from '../definitions/gridMessages';
import { COPY_FETCH_CHUNK_ROWS } from '../functions/gridClipboard';
import type { GridGroupSection } from '../functions/gridGrouping';
import {
  applyRangeRowChecked,
  countCheckedRows,
  createEmptyRowSelectionState,
  isRowChecked,
  pruneRowSelection,
  toggleRowChecked,
  toggleSelectAllRows,
  type GridRowSelectionState,
} from '../functions/gridRowSelection';

export interface UseGridRowSelectionOptions {
  readonly source: Ref<BaseRowWindowSource>;
  readonly containerId: Ref<string>;
  readonly filter: Ref<BaseView['filter'] | undefined>;
  readonly sorts: Ref<readonly BaseSort[]>;
  readonly isGrouped: ComputedRef<boolean>;
  readonly groupColumnId: Ref<string | undefined>;
  readonly groupSections: ComputedRef<readonly GridGroupSection[]>;
  readonly totalFlatRowCount: ComputedRef<number>;
  readonly allColumnIds: ComputedRef<readonly string[]>;
  readonly getCachedRowAtFlatIndex: (flatIndex: number) => BaseWindowRow | undefined;
  readonly translate?: Ref<GridTranslateFn>;
}

const MAX_SHIFT_SELECT_ROWS = 5000;

export function useGridRowSelection(options: UseGridRowSelectionOptions) {
  const state = shallowRef<GridRowSelectionState>(createEmptyRowSelectionState());
  const busy = shallowRef(false);
  const noticeMessage = shallowRef<string | null>(null);
  const getTranslate = (): GridTranslateFn =>
    options.translate?.value ?? defaultGridMessageTranslate;

  const totalDataRowCount = computed<number>(() => {
    if (!options.isGrouped.value) {
      return Math.max(0, options.totalFlatRowCount.value);
    }
    let total = 0;
    for (const section of options.groupSections.value) {
      total += section.count;
    }
    return total;
  });

  const selectedCount = computed<number>(() =>
    countCheckedRows(state.value, totalDataRowCount.value)
  );
  const hasSelection = computed<boolean>(() => selectedCount.value > 0);
  const allSelected = computed<boolean>(
    () => totalDataRowCount.value > 0 && selectedCount.value >= totalDataRowCount.value
  );
  const indeterminate = computed<boolean>(
    () => selectedCount.value > 0 && selectedCount.value < totalDataRowCount.value
  );

  // 切换容器、筛选或分组维度时清空勾选，避免把旧视图里的“全选”带到新数据集合。
  const resetKey = computed(() =>
    JSON.stringify({
      containerId: options.containerId.value,
      filter: options.filter.value ?? null,
      groupColumnId: options.groupColumnId.value ?? null,
    })
  );
  watch(resetKey, () => {
    clearSelection();
  });

  function clearSelection(): void {
    state.value = createEmptyRowSelectionState();
    noticeMessage.value = null;
  }

  function clearNotice(): void {
    noticeMessage.value = null;
  }

  function isChecked(rowId: string | undefined): boolean {
    return isRowChecked(state.value, rowId);
  }

  function buildBaseQuery(): BaseRowQuery {
    return {
      containerId: options.containerId.value,
      ...(options.filter.value ? { filter: options.filter.value } : {}),
      sorts: options.sorts.value,
    };
  }

  async function resolveRowIdsForFlatRange(
    startFlat: number,
    endFlat: number
  ): Promise<readonly string[]> {
    const low = Math.max(0, Math.min(startFlat, endFlat));
    const high = Math.max(startFlat, endFlat);
    const idColumn = options.allColumnIds.value[0];
    if (!idColumn) return [];

    if (!options.isGrouped.value) {
      const count = high - low + 1;
      if (count > MAX_SHIFT_SELECT_ROWS) {
        noticeMessage.value = formatGridMessage(getTranslate(), 'base.grid.batch.rangeTooLarge', {
          maxRows: MAX_SHIFT_SELECT_ROWS,
        });
        return [];
      }
      const ids: string[] = [];
      let cursor = low;
      while (cursor <= high) {
        const cached = options.getCachedRowAtFlatIndex(cursor);
        if (cached) {
          ids.push(cached.rowId);
          cursor += 1;
          continue;
        }
        // 连续拉取未命中缓存的区间段
        let fetchEnd = cursor;
        while (
          fetchEnd < high &&
          fetchEnd - cursor + 1 < COPY_FETCH_CHUNK_ROWS &&
          !options.getCachedRowAtFlatIndex(fetchEnd + 1)
        ) {
          fetchEnd += 1;
        }
        const page = await options.source.value.readWindow({
          ...buildBaseQuery(),
          columnIds: [idColumn],
          window: { kind: 'range', start: cursor, limit: fetchEnd - cursor + 1 },
        });
        for (const row of page.rows) {
          ids.push(row.rowId);
        }
        cursor = fetchEnd + 1;
      }
      return ids;
    }

    // 分组模式：遍历命中的分组段，跳过分组头本身，只收集数据行 ID
    const ids: string[] = [];
    const groupColId = options.groupColumnId.value;
    for (const section of options.groupSections.value) {
      if (section.collapsed || section.count === 0) continue;
      const firstRowFlat = section.headerFlatIndex + 1;
      const lastRowFlat = section.headerFlatIndex + section.count;
      const overlapStart = Math.max(low, firstRowFlat);
      const overlapEnd = Math.min(high, lastRowFlat);
      if (overlapStart > overlapEnd) continue;

      const startInGroup = overlapStart - firstRowFlat;
      const endInGroup = overlapEnd - firstRowFlat;
      let missing = false;
      const localIds: string[] = [];
      for (let flatIdx = overlapStart; flatIdx <= overlapEnd; flatIdx += 1) {
        const cached = options.getCachedRowAtFlatIndex(flatIdx);
        if (cached) {
          localIds.push(cached.rowId);
        } else {
          missing = true;
          break;
        }
      }
      if (!missing) {
        ids.push(...localIds);
        continue;
      }

      if (!groupColId) continue;
      const subBuckets =
        section.subBuckets && section.subBuckets.length > 0
          ? section.subBuckets
          : [{ key: section.key, count: section.count }];
      let bucketOffset = 0;
      for (const bucket of subBuckets) {
        const bStart = bucketOffset;
        const bEnd = bucketOffset + bucket.count - 1;
        const hitStart = Math.max(startInGroup, bStart);
        const hitEnd = Math.min(endInGroup, bEnd);
        if (hitStart <= hitEnd) {
          const page = await options.source.value.readWindow({
            ...buildBaseQuery(),
            columnIds: [idColumn],
            group: { columnId: groupColId, key: bucket.key },
            window: { kind: 'range', start: hitStart - bStart, limit: hitEnd - hitStart + 1 },
          });
          for (const row of page.rows) ids.push(row.rowId);
        }
        bucketOffset += bucket.count;
      }
    }
    return ids;
  }

  async function toggleRow(
    flatRowIndex: number,
    rowId: string,
    shiftKey: boolean
  ): Promise<void> {
    if (busy.value) return;
    noticeMessage.value = null;
    const anchor = state.value.anchorFlatRowIndex;
    if (shiftKey && anchor !== null && anchor !== flatRowIndex) {
      const targetChecked = !isRowChecked(state.value, rowId);
      busy.value = true;
      try {
        const rangeIds = await resolveRowIdsForFlatRange(anchor, flatRowIndex);
        if (rangeIds.length > 0) {
          state.value = applyRangeRowChecked(state.value, rangeIds, targetChecked, flatRowIndex);
        }
      } finally {
        busy.value = false;
      }
      return;
    }
    state.value = toggleRowChecked(state.value, rowId, flatRowIndex);
  }

  function toggleSelectAll(): void {
    if (busy.value) return;
    noticeMessage.value = null;
    state.value = toggleSelectAllRows(state.value, totalDataRowCount.value);
  }

  function pruneDeletedRows(removedRowIds: readonly string[]): void {
    const remaining = Math.max(0, totalDataRowCount.value - removedRowIds.length);
    state.value = pruneRowSelection(state.value, removedRowIds, remaining);
  }

  /**
   * 跨滚动窗口拉齐当前所有已勾选行的完整快照（供批量移入回收站或批量复制使用）。
   */
  async function resolveCheckedRows(params: {
    readonly columnIds: readonly string[];
    readonly maxRows: number;
    readonly limitErrorKey: GridMessageKey;
  }): Promise<readonly BaseWindowRow[] | null> {
    const count = selectedCount.value;
    if (count === 0) return [];
    if (count > params.maxRows) {
      noticeMessage.value = formatGridMessage(getTranslate(), params.limitErrorKey, {
        maxRows: params.maxRows,
        count,
      });
      return null;
    }

    const colIds = params.columnIds.length > 0 ? params.columnIds : options.allColumnIds.value;
    const baseQuery = buildBaseQuery();

    if (state.value.mode === 'explicit') {
      const targetIds = state.value.selectedIds;
      const rowsById = new Map<string, BaseWindowRow>();
      const missingIds: string[] = [];

      // 先尝试在当前已缓存的可见行里快速命中（仅当需求列全部已加载时复用）
      const flatCount = options.totalFlatRowCount.value;
      const targetSet = new Set(targetIds);
      for (let i = 0; i < flatCount && rowsById.size < targetSet.size; i += 1) {
        const cached = options.getCachedRowAtFlatIndex(i);
        if (!cached || !targetSet.has(cached.rowId)) continue;
        const hasAllCols = colIds.every(colId => Object.prototype.hasOwnProperty.call(cached.cells, colId));
        if (hasAllCols) {
          rowsById.set(cached.rowId, cached);
        }
      }
      for (const id of targetIds) {
        if (!rowsById.has(id)) missingIds.push(id);
      }

      if (missingIds.length > 0) {
        // 使用 locate + 单行窗口拉取跨窗口远端行，避免在十万行表上全表扫描
        for (const rowId of missingIds) {
          const located = await options.source.value.locate(baseQuery, rowId);
          if (located === null) continue;
          const page = await options.source.value.readWindow({
            ...baseQuery,
            columnIds: colIds,
            window: { kind: 'range', start: located, limit: 1 },
          });
          const row = page.rows[0];
          if (row && row.rowId === rowId) {
            rowsById.set(row.rowId, row);
          }
        }
      }

      const ordered: BaseWindowRow[] = [];
      for (const id of targetIds) {
        const found = rowsById.get(id);
        if (found) ordered.push(found);
      }
      return ordered;
    }

    // mode === 'all'：全选当前视图（排除 excludedIds），按块拉齐
    const excluded = new Set(state.value.excludedIds);
    const result: BaseWindowRow[] = [];
    if (!options.isGrouped.value) {
      const total = totalDataRowCount.value;
      for (let start = 0; start < total; start += COPY_FETCH_CHUNK_ROWS) {
        const limit = Math.min(COPY_FETCH_CHUNK_ROWS, total - start);
        const page = await options.source.value.readWindow({
          ...baseQuery,
          columnIds: colIds,
          window: { kind: 'range', start, limit },
        });
        for (const row of page.rows) {
          if (!excluded.has(row.rowId)) result.push(row);
        }
        if (page.rows.length < limit) break;
      }
      return result;
    }

    const groupColId = options.groupColumnId.value;
    if (!groupColId) return result;
    for (const section of options.groupSections.value) {
      const subBuckets =
        section.subBuckets && section.subBuckets.length > 0
          ? section.subBuckets
          : [{ key: section.key, count: section.count }];
      for (const bucket of subBuckets) {
        for (let start = 0; start < bucket.count; start += COPY_FETCH_CHUNK_ROWS) {
          const limit = Math.min(COPY_FETCH_CHUNK_ROWS, bucket.count - start);
          const page = await options.source.value.readWindow({
            ...baseQuery,
            columnIds: colIds,
            group: { columnId: groupColId, key: bucket.key },
            window: { kind: 'range', start, limit },
          });
          for (const row of page.rows) {
            if (!excluded.has(row.rowId)) result.push(row);
          }
          if (page.rows.length < limit) break;
        }
      }
    }
    return result;
  }

  return {
    state,
    busy,
    noticeMessage,
    totalDataRowCount,
    selectedCount,
    hasSelection,
    allSelected,
    indeterminate,
    isChecked,
    toggleRow,
    toggleSelectAll,
    clearSelection,
    clearNotice,
    pruneDeletedRows,
    resolveCheckedRows,
  };
}

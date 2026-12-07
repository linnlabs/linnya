import { useTimer } from '@linnya/renderer-ui';
import type { BaseRowQuery } from '@plugin/base/shared';
import { onScopeDispose, shallowRef, watch, type ComputedRef } from 'vue';
import type { BaseGridColumn, BaseGridTableSource } from '../definitions/gridTypes';
import type { GenerationStaleInfo } from '../functions/gridGeneration';

export interface UseGridGenerationStaleOptions {
  readonly table: ComputedRef<BaseGridTableSource>;
  readonly allColumns: ComputedRef<readonly BaseGridColumn[]>;
  readonly isRowInRunningBatch?: (columnId: string, rowId: string) => boolean;
}

/**
 * 找出受指定编辑列影响的生成列（包含其依据列与图片参考图列）。
 */
export function findDependentGenerationColumns(
  allColumns: readonly BaseGridColumn[],
  editedColumnId: string
): readonly BaseGridColumn[] {
  return allColumns.filter(col => {
    const settings = col.generation?.settings;
    if (!settings) return false;
    if (settings.inputColumnIds.includes(editedColumnId)) return true;
    return settings.kind === 'image' && settings.referenceColumnId === editedColumnId;
  });
}

/**
 * 合并连续行偏移，使单行写入只发 `limit: 1`，相邻多行粘贴只发极少区段查询而不重扫整列。
 */
function groupContiguousOffsets(
  entries: readonly { readonly rowId: string; readonly offset: number }[]
): readonly { readonly offset: number; readonly rowIds: readonly string[] }[] {
  if (entries.length === 0) return [];
  const sorted = [...entries].sort((a, b) => a.offset - b.offset);
  const ranges: { offset: number; rowIds: string[] }[] = [];
  for (const entry of sorted) {
    const last = ranges[ranges.length - 1];
    if (last && entry.offset === last.offset + last.rowIds.length) {
      last.rowIds.push(entry.rowId);
    } else if (!last || entry.offset !== last.offset + last.rowIds.length - 1) {
      ranges.push({ offset: entry.offset, rowIds: [entry.rowId] });
    }
  }
  return ranges;
}

/**
 * 管理生成列过期状态：
 * - 初始化与批次结束时按列同步；
 * - 依据列写回成功时仅按受影响行通过 `source.locate + generation.stale({ offset, limit: 1 })` 精确刷新，
 *   绝不整列重扫。
 */
export function useGridGenerationStale(options: UseGridGenerationStaleOptions) {
  const staleByColumn = shallowRef<ReadonlyMap<string, ReadonlyMap<string, GenerationStaleInfo>>>(
    new Map()
  );
  let staleGen = 0;
  let disposed = false;

  const pendingByColumn = new Map<string, Set<string>>();
  const flushTimer = useTimer();
  // 按 (rowId -> version) 记录本网格刚确认写回的版本，同步/异步 subscribe 回声都不再重复扫无关列。
  const handledVersionByRow = new Map<string, number>();
  // 记录通过 subscribe 提前入队的 (rowId -> version)，若本网格写回紧随其后确认则精确收敛为受影响列。
  const externalQueuedVersionByRow = new Map<string, number>();
  let unsubscribeExternal: (() => void) | null = null;

  function recordHandledVersion(rowId: string, version: number): void {
    handledVersionByRow.delete(rowId);
    handledVersionByRow.set(rowId, version);
    if (handledVersionByRow.size > 200) {
      const oldestKey = handledVersionByRow.keys().next().value;
      if (oldestKey !== undefined) {
        handledVersionByRow.delete(oldestKey);
      }
    }
  }

  function buildBaseQuery(): BaseRowQuery {
    const tbl = options.table.value;
    return {
      containerId: tbl.containerId,
      ...(tbl.filter ? { filter: tbl.filter } : {}),
      sorts: tbl.sorts ?? [],
    };
  }

  function applyColumnRowUpdates(
    columnId: string,
    checkedRowIds: readonly string[],
    hitsByRowId: ReadonlyMap<string, GenerationStaleInfo>
  ): void {
    const nextAll = new Map(staleByColumn.value);
    const nextCol = new Map(nextAll.get(columnId) ?? []);
    let changed = false;
    for (const rowId of checkedRowIds) {
      const hit = hitsByRowId.get(rowId);
      const prev = nextCol.get(rowId);
      if (hit) {
        if (
          !prev ||
          prev.inputsChanged !== hit.inputsChanged ||
          prev.settingsChanged !== hit.settingsChanged
        ) {
          nextCol.set(rowId, hit);
          changed = true;
        }
      } else if (prev !== undefined) {
        nextCol.delete(rowId);
        changed = true;
      }
    }
    if (!changed) return;
    nextAll.set(columnId, nextCol);
    staleByColumn.value = nextAll;
  }

  async function flushPendingRowChecks(): Promise<void> {
    if (disposed || pendingByColumn.size === 0) return;

    const tbl = options.table.value;
    const gen = tbl.source.generation;
    if (!gen) {
      pendingByColumn.clear();
      externalQueuedVersionByRow.clear();
      return;
    }

    const snapshot = new Map<string, string[]>();
    const allRowIds = new Set<string>();
    for (const [colId, rowSet] of pendingByColumn.entries()) {
      const ids = [...rowSet];
      if (ids.length === 0) continue;
      snapshot.set(colId, ids);
      for (const id of ids) allRowIds.add(id);
    }
    pendingByColumn.clear();
    externalQueuedVersionByRow.clear();
    if (snapshot.size === 0) return;

    const baseQuery = buildBaseQuery();
    const offsetByRowId = new Map<string, number | null>();
    await Promise.all(
      [...allRowIds].map(async rowId => {
        try {
          const idx = await tbl.source.locate(baseQuery, rowId);
          offsetByRowId.set(rowId, idx);
        } catch {
          offsetByRowId.set(rowId, null);
        }
      })
    );
    if (disposed) return;

    const viewId = tbl.source.layoutTarget?.viewId ?? undefined;
    await Promise.all(
      [...snapshot.entries()].map(async ([columnId, rowIds]) => {
        const located: { readonly rowId: string; readonly offset: number }[] = [];
        const missing: string[] = [];
        for (const rowId of rowIds) {
          const offset = offsetByRowId.get(rowId);
          if (typeof offset === 'number' && offset >= 0) {
            located.push({ rowId, offset });
          } else {
            missing.push(rowId);
          }
        }
        const hitsByRowId = new Map<string, GenerationStaleInfo>();
        for (const range of groupContiguousOffsets(located)) {
          try {
            const page = await gen.stale({
              containerId: tbl.containerId,
              columnId,
              ...(viewId ? { viewId } : {}),
              offset: range.offset,
              limit: range.rowIds.length,
            });
            for (const row of page.rows) {
              hitsByRowId.set(row.rowId, {
                inputsChanged: row.inputsChanged,
                settingsChanged: row.settingsChanged,
              });
            }
          } catch {
            // 单行过期查询失败时保留上次状态，不阻断表格交互。
          }
        }
        if (disposed) return;
        applyColumnRowUpdates(columnId, [...located.map(e => e.rowId), ...missing], hitsByRowId);
      })
    );
  }

  function scheduleRowCheck(columnId: string, rowId: string): void {
    let set = pendingByColumn.get(columnId);
    if (!set) {
      set = new Set<string>();
      pendingByColumn.set(columnId, set);
    }
    set.add(rowId);
    flushTimer.startIfIdle(() => {
      void flushPendingRowChecks();
    }, 0);
  }

  /**
   * 单元格写回成功后调用：仅对以 `columnId` 为依据（或参考图）的生成列按受影响行查询过期状态。
   */
  function notifyCellWriteConfirmed(rowId: string, columnId: string, version?: number): void {
    if (!options.table.value.source.generation) return;
    if (version !== undefined) {
      recordHandledVersion(rowId, version);
      if (externalQueuedVersionByRow.get(rowId) === version) {
        externalQueuedVersionByRow.delete(rowId);
        for (const set of pendingByColumn.values()) {
          set.delete(rowId);
        }
      }
    }

    // 若人工改写了生成列本身，移除该格旧过期标记（此时来源已变为人工改写）。
    const editedCol = options.allColumns.value.find(c => c.id === columnId);
    if (editedCol?.generation) {
      applyColumnRowUpdates(columnId, [rowId], new Map());
    }

    const dependentCols = findDependentGenerationColumns(options.allColumns.value, columnId);
    for (const aiCol of dependentCols) {
      scheduleRowCheck(aiCol.id, rowId);
    }
  }

  async function refreshStaleForColumn(columnId: string): Promise<void> {
    const gen = options.table.value.source.generation;
    if (!gen) return;
    const myGen = ++staleGen;
    const rowsMap = new Map<string, GenerationStaleInfo>();
    let offset: number | null = 0;
    try {
      while (offset !== null) {
        const page = await gen.stale({
          containerId: options.table.value.containerId,
          columnId,
          ...(options.table.value.source.layoutTarget?.viewId
            ? { viewId: options.table.value.source.layoutTarget.viewId }
            : {}),
          offset,
          limit: 500,
        });
        if (myGen !== staleGen || disposed) return;
        for (const row of page.rows) {
          rowsMap.set(row.rowId, {
            inputsChanged: row.inputsChanged,
            settingsChanged: row.settingsChanged,
          });
        }
        offset = page.nextOffset;
        if (rowsMap.size >= 5000) break;
      }
      const next = new Map(staleByColumn.value);
      next.set(columnId, rowsMap);
      staleByColumn.value = next;
    } catch {
      // 过期查询失败时保留上次状态，不阻断表格交互。
    }
  }

  function refreshAllStaleColumns(): void {
    if (!options.table.value.source.generation) return;
    for (const col of options.allColumns.value) {
      if (col.generation) {
        void refreshStaleForColumn(col.id);
      }
    }
  }

  // 监听来自详情面板等外部途径的行变更，按受影响的单行刷新生成列过期状态。
  watch(
    () => [options.table.value.source, options.table.value.containerId] as const,
    ([source, containerId]) => {
      unsubscribeExternal?.();
      unsubscribeExternal = null;
      if (!source.generation) return;
      unsubscribeExternal = source.subscribe(containerId, change => {
        if (handledVersionByRow.get(change.rowId) === change.version) return;
        externalQueuedVersionByRow.set(change.rowId, change.version);
        for (const col of options.allColumns.value) {
          if (!col.generation) continue;
          if (options.isRowInRunningBatch?.(col.id, change.rowId)) continue;
          scheduleRowCheck(col.id, change.rowId);
        }
      });
    },
    { immediate: true }
  );

  watch(
    () =>
      options.allColumns.value
        .filter(c => Boolean(c.generation))
        .map(c => `${c.id}:${c.generation?.revision ?? 0}`)
        .join(','),
    () => {
      refreshAllStaleColumns();
    },
    { immediate: true }
  );

  function getRowStaleInfo(columnId: string, rowId: string): GenerationStaleInfo | undefined {
    return staleByColumn.value.get(columnId)?.get(rowId);
  }

  function getColumnStaleCount(columnId: string): number {
    return staleByColumn.value.get(columnId)?.size ?? 0;
  }

  onScopeDispose(() => {
    disposed = true;
    staleGen += 1;
    flushTimer.cancel();
    pendingByColumn.clear();
    handledVersionByRow.clear();
    externalQueuedVersionByRow.clear();
    unsubscribeExternal?.();
    unsubscribeExternal = null;
  });

  return {
    staleByColumn,
    notifyCellWriteConfirmed,
    refreshStaleForColumn,
    refreshAllStaleColumns,
    getRowStaleInfo,
    getColumnStaleCount,
  };
}

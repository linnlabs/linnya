import { useTimer } from '@linnya/renderer-ui';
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

export function useGridGenerationStale(options: UseGridGenerationStaleOptions) {
  const staleByColumn = shallowRef<ReadonlyMap<string, ReadonlyMap<string, GenerationStaleInfo>>>(
    new Map()
  );
  let viewGeneration = 0;
  const requests = new Map<string, Map<string, GenerationStaleInfo | undefined>>();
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
      requests.get(columnId)?.set(rowId, hit);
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

    const snapshot = [...pendingByColumn];
    pendingByColumn.clear();
    externalQueuedVersionByRow.clear();
    const viewId = tbl.source.layoutTarget?.viewId ?? undefined;
    const view = viewGeneration;
    await Promise.all(snapshot.map(async ([columnId, ids]) => {
      const rowIds = [...ids];
      for (let offset = 0; offset < rowIds.length; offset += 500) {
        const batch = rowIds.slice(offset, offset + 500);
        try {
          const page = await gen.stale({ containerId: tbl.containerId, columnId, viewId, rowIds: batch });
          if (disposed || view !== viewGeneration) return;
          applyColumnRowUpdates(columnId, batch, new Map(page.rows.map(row => [row.rowId, row])));
        } catch {
          // 查询失败时保留该批次的原状态。
        }
      }
    }));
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
    const { source, containerId } = options.table.value;
    const gen = source.generation;
    if (!gen) return;
    const view = viewGeneration;
    const request = new Map<string, GenerationStaleInfo | undefined>();
    requests.set(columnId, request);
    const rowsMap = new Map<string, GenerationStaleInfo>();
    let offset: number | null = 0;
    try {
      while (offset !== null) {
        const page = await gen.stale({
          containerId,
          columnId,
          viewId: source.layoutTarget?.viewId ?? undefined,
          offset,
          limit: 500,
        });
        if (requests.get(columnId) !== request || view !== viewGeneration || disposed) return;
        for (const row of page.rows) {
          rowsMap.set(row.rowId, {
            inputsChanged: row.inputsChanged,
            settingsChanged: row.settingsChanged,
          });
        }
        offset = page.nextOffset;
        if (rowsMap.size >= 5000) break;
      }
      // 全列分页期间收到的精确行更新更新鲜，不能被先前读出的分页覆盖。
      for (const [id, hit] of request) {
        if (hit) rowsMap.set(id, hit);
        else rowsMap.delete(id);
      }
      const next = new Map(staleByColumn.value);
      next.set(columnId, rowsMap);
      staleByColumn.value = next;
    } catch {
      // 过期查询失败时保留上次状态，不阻断表格交互。
    } finally {
      if (requests.get(columnId) === request) requests.delete(columnId);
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
    [() => options.table.value.source, () => options.table.value.containerId] as const,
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
    [
      () => options.table.value.containerId,
      () => options.table.value.source.layoutTarget?.viewId,
      () => JSON.stringify(options.table.value.filter),
      () => options.allColumns.value
        .filter(c => Boolean(c.generation))
        .map(c => `${c.id}:${c.generation?.revision ?? 0}`)
        .join(','),
    ] as const,
    () => {
      viewGeneration++;
      requests.clear();
      staleByColumn.value = new Map();
      pendingByColumn.clear();
      handledVersionByRow.clear();
      externalQueuedVersionByRow.clear();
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
    requests.clear();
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

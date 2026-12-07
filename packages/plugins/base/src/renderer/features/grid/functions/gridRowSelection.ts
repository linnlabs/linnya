export type GridRowSelectionMode = 'explicit' | 'all';

export interface GridRowSelectionState {
  readonly mode: GridRowSelectionMode;
  /** mode === 'explicit' 时已勾选的行 ID（保留勾选/区间顺序）。 */
  readonly selectedIds: readonly string[];
  /** mode === 'all' 时从“当前视图全选”中取消勾选的行 ID。 */
  readonly excludedIds: readonly string[];
  /** 最近一次点击勾选的行所在逻辑扁平索引，供 Shift 连选使用。 */
  readonly anchorFlatRowIndex: number | null;
}

export function createEmptyRowSelectionState(): GridRowSelectionState {
  return {
    mode: 'explicit',
    selectedIds: [],
    excludedIds: [],
    anchorFlatRowIndex: null,
  };
}

export function isRowChecked(state: GridRowSelectionState, rowId: string | undefined): boolean {
  if (!rowId) return false;
  if (state.mode === 'all') {
    return !state.excludedIds.includes(rowId);
  }
  return state.selectedIds.includes(rowId);
}

export function countCheckedRows(state: GridRowSelectionState, totalDataRowCount: number): number {
  const safeTotal = Math.max(0, Math.floor(totalDataRowCount));
  if (safeTotal === 0) return 0;
  if (state.mode === 'all') {
    return Math.max(0, safeTotal - state.excludedIds.length);
  }
  return state.selectedIds.length;
}

export function toggleRowChecked(
  state: GridRowSelectionState,
  rowId: string,
  flatRowIndex: number
): GridRowSelectionState {
  if (state.mode === 'all') {
    const excluded = state.excludedIds.includes(rowId)
      ? state.excludedIds.filter(id => id !== rowId)
      : [...state.excludedIds, rowId];
    return {
      mode: 'all',
      selectedIds: [],
      excludedIds: excluded,
      anchorFlatRowIndex: flatRowIndex,
    };
  }
  const exists = state.selectedIds.includes(rowId);
  const nextSelected = exists
    ? state.selectedIds.filter(id => id !== rowId)
    : [...state.selectedIds, rowId];
  return {
    mode: 'explicit',
    selectedIds: nextSelected,
    excludedIds: [],
    anchorFlatRowIndex: flatRowIndex,
  };
}

export function applyRangeRowChecked(
  state: GridRowSelectionState,
  rowIds: readonly string[],
  checked: boolean,
  anchorFlatRowIndex: number
): GridRowSelectionState {
  if (rowIds.length === 0) {
    return { ...state, anchorFlatRowIndex };
  }
  const targetSet = new Set(rowIds);
  if (state.mode === 'all') {
    if (checked) {
      return {
        mode: 'all',
        selectedIds: [],
        excludedIds: state.excludedIds.filter(id => !targetSet.has(id)),
        anchorFlatRowIndex,
      };
    }
    const existing = new Set(state.excludedIds);
    const nextExcluded = [...state.excludedIds];
    for (const id of rowIds) {
      if (!existing.has(id)) {
        existing.add(id);
        nextExcluded.push(id);
      }
    }
    return {
      mode: 'all',
      selectedIds: [],
      excludedIds: nextExcluded,
      anchorFlatRowIndex,
    };
  }

  if (checked) {
    const existing = new Set(state.selectedIds);
    const nextSelected = [...state.selectedIds];
    for (const id of rowIds) {
      if (!existing.has(id)) {
        existing.add(id);
        nextSelected.push(id);
      }
    }
    return {
      mode: 'explicit',
      selectedIds: nextSelected,
      excludedIds: [],
      anchorFlatRowIndex,
    };
  }
  return {
    mode: 'explicit',
    selectedIds: state.selectedIds.filter(id => !targetSet.has(id)),
    excludedIds: [],
    anchorFlatRowIndex,
  };
}

export function toggleSelectAllRows(
  state: GridRowSelectionState,
  totalDataRowCount: number
): GridRowSelectionState {
  const safeTotal = Math.max(0, Math.floor(totalDataRowCount));
  if (safeTotal === 0) {
    return createEmptyRowSelectionState();
  }
  const checkedCount = countCheckedRows(state, safeTotal);
  if (checkedCount >= safeTotal) {
    return createEmptyRowSelectionState();
  }
  return {
    mode: 'all',
    selectedIds: [],
    excludedIds: [],
    anchorFlatRowIndex: null,
  };
}

export function pruneRowSelection(
  state: GridRowSelectionState,
  removedRowIds: readonly string[],
  remainingTotalDataRowCount: number
): GridRowSelectionState {
  if (remainingTotalDataRowCount <= 0) {
    return createEmptyRowSelectionState();
  }
  const removed = new Set(removedRowIds);
  if (state.mode === 'all') {
    const nextExcluded = state.excludedIds.filter(id => !removed.has(id));
    if (remainingTotalDataRowCount <= nextExcluded.length) {
      return createEmptyRowSelectionState();
    }
    return {
      ...state,
      excludedIds: nextExcluded,
    };
  }
  const nextSelected = state.selectedIds.filter(id => !removed.has(id));
  if (nextSelected.length === 0) {
    return createEmptyRowSelectionState();
  }
  return {
    ...state,
    selectedIds: nextSelected,
  };
}

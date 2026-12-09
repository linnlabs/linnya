import { clamp } from '@linnya/foundation';
import type { BaseGridRowHeight } from '../definitions/gridTypes';

export interface GridCellAddress {
  /** 行的稳定业务身份；键盘远跳至尚未加载的窗口时暂为 null，数据到货后立即回填。 */
  readonly rowId: string | null;
  readonly columnId: string;
  readonly rowIndex: number;
  readonly columnIndex: number;
}

export interface GridSelectionState {
  readonly active: GridCellAddress | null;
  readonly anchor: GridCellAddress | null;
  readonly focus: GridCellAddress | null;
}

export interface GridNormalizedBounds {
  readonly startRow: number;
  readonly endRow: number;
  readonly startCol: number;
  readonly endCol: number;
  readonly rowCount: number;
  readonly colCount: number;
  readonly anchorRowId: string | null;
  readonly anchorColumnId: string;
  readonly focusRowId: string | null;
  readonly focusColumnId: string;
}

export interface GridKeyboardMoveInput {
  readonly state: GridSelectionState;
  readonly key: string;
  readonly shiftKey: boolean;
  readonly primaryModKey: boolean;
  readonly rowCount: number;
  readonly columnIds: readonly string[];
  readonly viewportHeight: number;
  readonly rowHeight: BaseGridRowHeight;
  readonly resolveRowId: (rowIndex: number) => string | null;
  readonly nearestDataIndex: (rowIndex: number) => number | null;
}

export interface GridKeyboardMoveResult {
  readonly handled: boolean;
  readonly state: GridSelectionState;
  readonly revealRowIndex: number | null;
  readonly revealColumnIndex: number | null;
}

export function createEmptySelectionState(): GridSelectionState {
  return { active: null, anchor: null, focus: null };
}

export function selectSingleCell(address: GridCellAddress): GridSelectionState {
  return {
    active: address,
    anchor: address,
    focus: address,
  };
}

export function extendSelectionTo(
  state: GridSelectionState,
  target: GridCellAddress
): GridSelectionState {
  const anchor = state.anchor ?? state.active ?? target;
  return {
    active: target,
    anchor,
    focus: target,
  };
}

export function collapseSelectionToActive(state: GridSelectionState): GridSelectionState {
  if (!state.active) return state;
  return selectSingleCell(state.active);
}

export function isMultiCellSelection(state: GridSelectionState): boolean {
  if (!state.anchor || !state.focus) return false;
  return (
    state.anchor.rowIndex !== state.focus.rowIndex ||
    state.anchor.columnId !== state.focus.columnId
  );
}

export function getSelectionBounds(
  state: GridSelectionState,
  columnIds: readonly string[]
): GridNormalizedBounds | null {
  const anchor = state.anchor ?? state.active;
  const focus = state.focus ?? state.active;
  if (!anchor || !focus) return null;

  const anchorCol = columnIds.indexOf(anchor.columnId);
  const focusCol = columnIds.indexOf(focus.columnId);
  if (anchorCol < 0 || focusCol < 0) return null;

  const startRow = Math.min(anchor.rowIndex, focus.rowIndex);
  const endRow = Math.max(anchor.rowIndex, focus.rowIndex);
  const startCol = Math.min(anchorCol, focusCol);
  const endCol = Math.max(anchorCol, focusCol);

  return {
    startRow,
    endRow,
    startCol,
    endCol,
    rowCount: endRow - startRow + 1,
    colCount: endCol - startCol + 1,
    anchorRowId: anchor.rowId,
    anchorColumnId: anchor.columnId,
    focusRowId: focus.rowId,
    focusColumnId: focus.columnId,
  };
}

/**
 * 行号区分多选分组中同一记录的不同出现位置。窗口未到货时仍可定位到逻辑格。
 */
export function isCellActive(
  state: GridSelectionState,
  rowIndex: number,
  rowId: string | null,
  columnId: string
): boolean {
  const active = state.active;
  return Boolean(
    active && active.columnId === columnId && active.rowIndex === rowIndex &&
    (active.rowId === null || rowId === null || active.rowId === rowId)
  );
}

/**
 * 判断某格是否处于当前单格或跨窗口矩形选区内。
 * 矩形区间通过稳定锚点/焦点解析后的逻辑边界 O(1) 判定，不依赖中间行是否挂载。
 */
export function isCellSelected(
  state: GridSelectionState,
  rowIndex: number,
  rowId: string | null,
  columnId: string,
  columnIndex: number,
  bounds: GridNormalizedBounds | null
): boolean {
  if (!bounds) return false;
  if (bounds.rowCount === 1 && bounds.colCount === 1) {
    return isCellActive(state, rowIndex, rowId, columnId);
  }
  return (
    rowIndex >= bounds.startRow &&
    rowIndex <= bounds.endRow &&
    columnIndex >= bounds.startCol &&
    columnIndex <= bounds.endCol
  );
}

function hydrateAddress(
  address: GridCellAddress | null,
  resolveRowId: (rowIndex: number) => string | null
): GridCellAddress | null {
  if (!address || address.rowId !== null) return address;
  const resolved = resolveRowId(address.rowIndex);
  if (resolved === null) return address;
  return { ...address, rowId: resolved };
}

/**
 * 当远跳目标窗口数据到货后，把尚未锁定稳定行 ID 的选区端点回填成正式 rowId。
 */
export function hydrateSelectionRowIds(
  state: GridSelectionState,
  resolveRowId: (rowIndex: number) => string | null
): GridSelectionState {
  const active = hydrateAddress(state.active, resolveRowId);
  const anchor = hydrateAddress(state.anchor, resolveRowId);
  const focus = hydrateAddress(state.focus, resolveRowId);

  if (active === state.active && anchor === state.anchor && focus === state.focus) {
    return state;
  }
  return { active, anchor, focus };
}

/**
 * 排序变更或外部数据写入引起行位置移动后，按 locate 返回的新行号校正选区端点。
 * 若活动行离开当前视图，焦点落到相邻可见行并清空失效的跨行选区。
 */
export function reconcileSelectionAfterLocate(
  state: GridSelectionState,
  locateAddress: (address: GridCellAddress) => number | null | undefined,
  rowCount: number,
  columnIds: readonly string[],
  nearestDataIndex = (index: number): number | null => clamp(index, 0, rowCount - 1)
): GridSelectionState {
  if (rowCount <= 0 || columnIds.length === 0 || !state.active) {
    return createEmptySelectionState();
  }

  function resolveColIndex(columnId: string, fallbackIndex: number): { id: string; index: number } {
    const exact = columnIds.indexOf(columnId);
    if (exact >= 0) return { id: columnId, index: exact };
    const clamped = clamp(fallbackIndex, 0, columnIds.length - 1);
    return { id: columnIds[clamped], index: clamped };
  }

  function reconcileAddress(address: GridCellAddress): GridCellAddress | null {
    const col = resolveColIndex(address.columnId, address.columnIndex);
    const nextRowIndex = locateAddress(address);
    if (nextRowIndex === null) return null;
    return {
      rowId: address.rowId,
      columnId: col.id,
      rowIndex: clamp(nextRowIndex ?? address.rowIndex, 0, rowCount - 1),
      columnIndex: col.index,
    };
  }

  const nextActive = reconcileAddress(state.active);
  if (!nextActive) {
    const fallbackRow = nearestDataIndex(state.active.rowIndex);
    if (fallbackRow === null) return createEmptySelectionState();
    const col = resolveColIndex(state.active.columnId, state.active.columnIndex);
    return selectSingleCell({
      rowId: null,
      columnId: col.id,
      rowIndex: fallbackRow,
      columnIndex: col.index,
    });
  }

  const nextAnchor = state.anchor ? reconcileAddress(state.anchor) : nextActive;
  const nextFocus = state.focus ? reconcileAddress(state.focus) : nextActive;
  if (!nextAnchor || !nextFocus) {
    return selectSingleCell(nextActive);
  }

  return {
    active: nextActive,
    anchor: nextAnchor,
    focus: nextFocus,
  };
}

export function mapSelectionRowIndices(
  state: GridSelectionState,
  mapIndex: (index: number) => number
): GridSelectionState {
  function moveAddress(address: GridCellAddress | null): GridCellAddress | null {
    if (!address) return null;
    const rowIndex = mapIndex(address.rowIndex);
    return rowIndex === address.rowIndex ? address : { ...address, rowIndex };
  }
  const active = moveAddress(state.active);
  const anchor = moveAddress(state.anchor);
  const focus = moveAddress(state.focus);
  return active === state.active && anchor === state.anchor && focus === state.focus
    ? state
    : { active, anchor, focus };
}

export function moveSelectionByKeyboard(input: GridKeyboardMoveInput): GridKeyboardMoveResult {
  const {
    state,
    key,
    shiftKey,
    primaryModKey,
    rowCount,
    columnIds,
    viewportHeight,
    rowHeight,
    resolveRowId,
    nearestDataIndex,
  } = input;

  if (rowCount <= 0 || columnIds.length === 0) {
    return { handled: false, state, revealRowIndex: null, revealColumnIndex: null };
  }

  const maxRow = rowCount - 1;
  const maxCol = columnIds.length - 1;

  const base = state.active;
  if (!base) {
    if (!['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(key)) {
      return { handled: false, state, revealRowIndex: null, revealColumnIndex: null };
    }
    // 首次方向键从第一条可见记录进入网格，避免把分组标题当成数据格。
    const firstRow = nearestDataIndex(0);
    if (firstRow === null) {
      return { handled: false, state, revealRowIndex: null, revealColumnIndex: null };
    }
    return {
      handled: true,
      state: selectSingleCell({
        rowId: resolveRowId(firstRow),
        columnId: columnIds[0],
        rowIndex: firstRow,
        columnIndex: 0,
      }),
      revealRowIndex: firstRow,
      revealColumnIndex: 0,
    };
  }

  const currentRow = clamp(base.rowIndex, 0, maxRow);
  const currentColIdx = columnIds.indexOf(base.columnId);
  const currentCol = currentColIdx >= 0 ? currentColIdx : clamp(base.columnIndex, 0, maxCol);
  const pageSize = Math.max(1, Math.floor(viewportHeight / rowHeight));

  let nextRow = currentRow;
  let nextCol = currentCol;
  let extend = shiftKey;

  switch (key) {
    case 'ArrowUp':
      nextRow = primaryModKey ? 0 : Math.max(0, currentRow - 1);
      break;
    case 'ArrowDown':
      nextRow = primaryModKey ? maxRow : Math.min(maxRow, currentRow + 1);
      break;
    case 'ArrowLeft':
      nextCol = primaryModKey ? 0 : Math.max(0, currentCol - 1);
      break;
    case 'ArrowRight':
      nextCol = primaryModKey ? maxCol : Math.min(maxCol, currentCol + 1);
      break;
    case 'PageUp':
      nextRow = Math.max(0, currentRow - pageSize);
      break;
    case 'PageDown':
      nextRow = Math.min(maxRow, currentRow + pageSize);
      break;
    case 'Home':
      nextCol = 0;
      if (primaryModKey) nextRow = 0;
      break;
    case 'End':
      nextCol = maxCol;
      if (primaryModKey) nextRow = maxRow;
      break;
    case 'Tab': {
      extend = false;
      if (shiftKey) {
        if (currentCol > 0) {
          nextCol = currentCol - 1;
        } else if (currentRow > 0) {
          nextRow = currentRow - 1;
          nextCol = maxCol;
        } else {
          // 抵达表首格时放行 Shift+Tab，不制造键盘陷阱。
          return { handled: false, state, revealRowIndex: null, revealColumnIndex: null };
        }
      } else if (currentCol < maxCol) {
        nextCol = currentCol + 1;
      } else if (currentRow < maxRow) {
        nextRow = currentRow + 1;
        nextCol = 0;
      } else {
        // 抵达表尾格时放行 Tab，让焦点自然移出网格。
        return { handled: false, state, revealRowIndex: null, revealColumnIndex: null };
      }
      break;
    }
    default:
      return { handled: false, state, revealRowIndex: null, revealColumnIndex: null };
  }

  const target: GridCellAddress = {
    rowId: resolveRowId(nextRow),
    columnId: columnIds[nextCol],
    rowIndex: nextRow,
    columnIndex: nextCol,
  };

  const nextState = extend ? extendSelectionTo(state, target) : selectSingleCell(target);
  return {
    handled: true,
    state: nextState,
    revealRowIndex: nextRow,
    revealColumnIndex: nextCol,
  };
}

/**
 * 选中当前视图的全部记录与全部可见列（包括尚未加载到窗口缓存的行），
 * 保留活动格落在当前焦点或首格，便于后续整表复制或上限校验。
 */
export function selectAllCells(input: {
  readonly state: GridSelectionState;
  readonly rowCount: number;
  readonly columnIds: readonly string[];
  readonly resolveRowId: (rowIndex: number) => string | null;
}): GridSelectionState {
  if (input.rowCount <= 0 || input.columnIds.length === 0) {
    return createEmptySelectionState();
  }
  const lastRow = input.rowCount - 1;
  const lastCol = input.columnIds.length - 1;
  const anchor: GridCellAddress = {
    rowId: input.resolveRowId(0),
    columnId: input.columnIds[0],
    rowIndex: 0,
    columnIndex: 0,
  };
  const focus: GridCellAddress = {
    rowId: input.resolveRowId(lastRow),
    columnId: input.columnIds[lastCol],
    rowIndex: lastRow,
    columnIndex: lastCol,
  };
  return {
    active: input.state.active ?? anchor,
    anchor,
    focus,
  };
}

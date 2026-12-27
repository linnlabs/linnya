import { isEditableEventTarget } from '../../../shared/functions/isEditableEventTarget';
import { clamp } from '@linnya/foundation';
import { isModalOverlayOpen } from '@linnya/renderer-ui';
import {
  computed,
  nextTick,
  shallowRef,
  watch,
  type ComputedRef,
  type Ref,
  type ShallowRef,
} from 'vue';
import type { JsonValue } from '@app/schemas';
import type { BaseGridColumn } from '../definitions/gridTypes';
import type { GridCellEditorRegistry } from '../definitions/cellEditorRegistry';
import type { PrepareGridSelection } from '../definitions/gridSelectionWindow';
import type { GridRowAxis } from '../definitions/gridRowAxis';
import {
  isDirectTypeStartKey,
  isImeStartKey,
  resolveCellEditorRegistration,
  type GridEditCommitReason,
  type GridEditSession,
} from '../functions/cellEditors';
import { isSourceLockedColumn } from '../functions/columnIngestSource';
import type { SplitGridColumnsResult } from '../functions/columnLayout';
import {
  createEmptySelectionState,
  extendSelectionTo,
  getSelectionBounds,
  hydrateSelectionRowIds,
  isCellActive,
  isCellSelected,
  mapSelectionRowIndices,
  moveSelectionByKeyboard,
  reconcileSelectionAfterLocate,
  selectAllCells,
  selectSingleCell,
  type GridCellAddress,
  type GridSelectionState,
} from '../functions/gridSelection';
import {
  rowBoundsAtIndex,
  stepRowIndexByKeyboard,
  type ComputedRowWindow,
  type RowKeyboardStepAction,
  type RowScrollGeometry,
} from '../functions/rowPositionMapping';

export interface GridSelectionEditAdapter {
  readonly session: ShallowRef<GridEditSession | null>;
  startEdit(params: {
    readonly rowIndex: number;
    readonly column: BaseGridColumn;
    readonly initialText?: string;
  }): boolean;
  cancelEdit(): void;
  commitEdit(): Promise<boolean>;
  commitValue(nextValue: JsonValue): Promise<boolean>;
  toggleCheckboxCell(params: { readonly rowIndex: number; readonly column: BaseGridColumn }): Promise<boolean>;
  clickCellValue(params: {
    readonly rowIndex: number;
    readonly column: BaseGridColumn;
    readonly target: Element;
    readonly clickCount: number;
  }): Promise<boolean> | null;
  isClickWriteTarget?(params: {
    readonly rowIndex: number;
    readonly column: BaseGridColumn;
    readonly target: Element;
  }): boolean;
  isClickWrittenCell(params: { readonly rowIndex: number; readonly column: BaseGridColumn }): boolean;
  resolveConflictUseMine(): Promise<boolean>;
  resolveConflictUseLatest(): boolean;
  isEditingCell(rowId: string | null, columnId: string): boolean;
}

export interface GridSelectionAndKeyboardOptions {
  readonly viewportRef: ShallowRef<HTMLDivElement | null>;
  readonly rowCount: Ref<number>;
  readonly windowRevision: Ref<number>;
  readonly geometry: ComputedRef<RowScrollGeometry>;
  readonly rowWindow: ComputedRef<ComputedRowWindow>;
  readonly allColumnIds: ComputedRef<readonly string[]>;
  readonly columnIndexById: ComputedRef<ReadonlyMap<string, number>>;
  readonly columnById: ComputedRef<ReadonlyMap<string, BaseGridColumn>>;
  readonly columnSplit: ComputedRef<SplitGridColumnsResult>;
  readonly virtualColumnIds: ComputedRef<readonly string[]>;
  readonly nearestDataIndex: (rowIndex: number) => number | null;
  /** 键盘上下移动用的可停留行；分组时跳过组头和折叠组。 */
  readonly rowAxis: ComputedRef<GridRowAxis>;
  readonly resolveRowIdAt: (rowIndex: number) => string | null;
  readonly revealCell: (rowIndex: number | null, columnIndex: number | null) => void;
  readonly applyLogicalScrollTop: (nextLogical: number) => void;
  readonly editController: GridSelectionEditAdapter;
  readonly editorRegistry: Ref<GridCellEditorRegistry>;
  readonly onOpenCell?: (rowId: string, columnId: string) => void;
  readonly onLockedCellEditAttempt?: (column: BaseGridColumn) => void;
  readonly onCopyRequested?: () => void;
  readonly onCutRequested?: () => void;
  readonly onClearRequested?: () => void;
  readonly onFillDownRequested?: () => void;
  readonly onInsertRowBelowRequested?: () => void;
  readonly onFindRequested?: () => void;
  readonly onOpenRowDetailRequested?: (rowIndex: number, rowId: string) => void;
}

/**
 * 编排基于稳定行/列身份的选区状态、排序或筛选后重定位、Roving Tabindex 焦点保底、
 * 表体点击委托与网格键盘导航。
 */
export function useGridSelectionAndKeyboard(options: GridSelectionAndKeyboardOptions) {
  const selectionState = shallowRef<GridSelectionState>(createEmptySelectionState());

  let hadGridFocus = false;

  const selectionBounds = computed(() =>
    getSelectionBounds(selectionState.value, options.allColumnIds.value)
  );

  const isActiveCellMounted = computed(() => {
    const active = selectionState.value.active;
    if (!active) return false;
    const { renderFirst, renderLast } = options.rowWindow.value;
    if (active.rowIndex < renderFirst || active.rowIndex > renderLast) return false;
    if (options.columnSplit.value.frozenLeftColumns.some(col => col.id === active.columnId)) {
      return true;
    }
    return options.virtualColumnIds.value.includes(active.columnId);
  });

  async function focusActiveCellDom(): Promise<void> {
    await nextTick();
    const viewport = options.viewportRef.value;
    const active = selectionState.value.active;
    if (!viewport || !active) return;

    const escapedColId =
      typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
        ? CSS.escape(active.columnId)
        : active.columnId.replace(/["\\]/g, '\\$&');
    const selector = `.base-grid__cell[data-row-index="${active.rowIndex}"][data-column-id="${escapedColId}"]`;
    const cellEl = viewport.querySelector<HTMLElement>(selector);
    if (cellEl) {
      // 使用 preventScroll 避免浏览器原生聚焦滚动打乱超长表的算术逻辑映射。
      cellEl.focus({ preventScroll: true });
      return;
    }
    viewport.focus({ preventScroll: true });
  }

  const prepareWindowSelection: PrepareGridSelection = async window => {
    const current = selectionState.value;
    const columns = options.allColumnIds.value;
    const endpoints = [current.active, current.anchor, current.focus];
    // 多选分组里同一 rowId 可以出现多次，按端点位置去重。
    const addressKey = (address: GridCellAddress) => `${address.rowIndex}:${address.rowId}`;
    const unique = new Map(endpoints.flatMap(address =>
      address?.rowId ? [[addressKey(address), { id: address.rowId, index: address.rowIndex }] as const] : []
    ));
    const located = new Map(await Promise.all([...unique].map(async ([key, { id, index }]) =>
      [key, await window.locateRow(id, index)] as const
    )));
    const next = hydrateSelectionRowIds(
      reconcileSelectionAfterLocate(
        current, address => located.get(addressKey(address)), window.rowCount, columns, window.nearestDataIndex
      ),
      window.resolveRowId
    );
    return () => {
      if (selectionState.value !== current || options.allColumnIds.value !== columns) return false;
      selectionState.value = next;
      return true;
    };
  };

  function moveSelectionRows(moveIndex: (index: number) => number): void {
    selectionState.value = mapSelectionRowIndices(selectionState.value, moveIndex);
  }

  function adoptGroupCollapse(locateAddress: (address: GridCellAddress) => number | null): void {
    selectionState.value = hydrateSelectionRowIds(
      reconcileSelectionAfterLocate(selectionState.value, locateAddress,
        options.rowCount.value, options.allColumnIds.value, options.nearestDataIndex),
      options.resolveRowIdAt
    );
  }

  function resetSelection(): void {
    if (selectionState.value.active) selectionState.value = createEmptySelectionState();
  }

  function dismissCellSelection(): void {
    resetSelection();
    commitEditOnBlur();
  }

  function selectRangeBounds(bounds: {
    readonly startRow: number;
    readonly endRow: number;
    readonly startCol: number;
    readonly endCol: number;
    /** 已知端点是哪条记录时带上：那一行可能还没读到，窗口换新后要靠它跟着记录走。 */
    readonly startRowId?: string;
    readonly endRowId?: string;
  }): void {
    const count = options.rowCount.value;
    const cols = options.allColumnIds.value;
    if (count <= 0 || cols.length === 0) return;
    const startRow = clamp(bounds.startRow, 0, count - 1);
    const endRow = clamp(bounds.endRow, startRow, count - 1);
    const startCol = clamp(bounds.startCol, 0, cols.length - 1);
    const endCol = clamp(bounds.endCol, startCol, cols.length - 1);
    const anchor: GridCellAddress = {
      rowId: bounds.startRowId ?? options.resolveRowIdAt(startRow),
      columnId: cols[startCol],
      rowIndex: startRow,
      columnIndex: startCol,
    };
    const focus: GridCellAddress = {
      rowId: bounds.endRowId ?? options.resolveRowIdAt(endRow),
      columnId: cols[endCol],
      rowIndex: endRow,
      columnIndex: endCol,
    };
    selectionState.value = { active: anchor, anchor, focus };
  }

  /** 选中并滚到一片刚被改动的格子。焦点原来不在网格里（例如在记录详情）时不抢过来。 */
  function revealRange(bounds: Parameters<typeof selectRangeBounds>[0]): void {
    selectRangeBounds(bounds);
    options.revealCell(bounds.startRow, bounds.startCol);
    if (hadGridFocus) void focusActiveCellDom();
  }

  watch(options.windowRevision, () => {
    const current = selectionState.value;
    const hydrated = hydrateSelectionRowIds(current, options.resolveRowIdAt);
    if (hydrated !== current) {
      selectionState.value = hydrated;
    }
  });

  watch([isActiveCellMounted, () => selectionState.value.active?.rowIndex], ([mounted]) => {
    const viewport = options.viewportRef.value;
    if (!viewport || !hadGridFocus) return;
    if (!mounted) {
      if (!viewport.contains(document.activeElement) || document.activeElement === viewport) {
        viewport.focus({ preventScroll: true });
      }
      return;
    }
    if (!options.editController.session.value) {
      void focusActiveCellDom();
    }
  });

  function onViewportFocusIn(): void {
    hadGridFocus = true;
  }

  function onViewportFocusOut(event: FocusEvent): void {
    const viewport = options.viewportRef.value;
    const nextTarget = event.relatedTarget;
    if (viewport && nextTarget instanceof Node && viewport.contains(nextTarget)) {
      return;
    }
    if (
      nextTarget === null && selectionState.value.active && !isActiveCellMounted.value && viewport
    ) {
      viewport.focus({ preventScroll: true });
      return;
    }
    hadGridFocus = false;
  }

  function resolveCellTargetFromEvent(event: Event): {
    readonly rowIndex: number;
    readonly rowId: string | null;
    readonly columnId: string;
    readonly columnIndex: number;
    readonly column: BaseGridColumn;
  } | null {
    const target = event.target;
    if (!(target instanceof Element)) return null;
    const cellEl = target.closest<HTMLElement>('.base-grid__cell[data-column-id]');
    if (!cellEl) return null;

    const rowIndexRaw = cellEl.dataset.rowIndex;
    const columnId = cellEl.dataset.columnId;
    if (rowIndexRaw === undefined || !columnId) return null;
    const rowIndex = Number(rowIndexRaw);
    const columnIndex = options.columnIndexById.value.get(columnId);
    const column = options.columnById.value.get(columnId);
    if (!Number.isSafeInteger(rowIndex) || columnIndex === undefined || !column) return null;

    return {
      rowIndex,
      rowId: cellEl.dataset.rowId ?? options.resolveRowIdAt(rowIndex),
      columnId,
      columnIndex,
      column,
    };
  }

  async function onBodyMouseDown(event: MouseEvent): Promise<void> {
    if (event.button !== 0) return;
    const hit = resolveCellTargetFromEvent(event);
    if (!hit) return;

    const eventTarget = event.target instanceof Element ? event.target : null;

    if (
      options.editController.session.value &&
      !options.editController.isEditingCell(hit.rowId, hit.columnId)
    ) {
      const committed = await options.editController.commitEdit();
      if (!committed) return;
    }

    const target: GridCellAddress = {
      rowId: hit.rowId,
      columnId: hit.columnId,
      rowIndex: hit.rowIndex,
      columnIndex: hit.columnIndex,
    };
    selectionState.value = event.shiftKey
      ? extendSelectionTo(selectionState.value, target)
      : selectSingleCell(target);
    hadGridFocus = true;
    if (hit.rowId) options.onOpenCell?.(hit.rowId, hit.columnId);

    // 点击网址链接时先把选中格移到当前格，再保留浏览器默认链接跳转，不拦进编辑态。
    if (eventTarget?.closest('[data-cell-link="true"]')) {
      return;
    }

    const reg = resolveCellEditorRegistration(options.editorRegistry.value, hit.column.type);
    if (
      !event.shiftKey &&
      reg.interactionMode === 'checkbox-toggle' &&
      eventTarget?.closest('[data-checkbox-toggle="true"]')
    ) {
      event.preventDefault();
      if (isSourceLockedColumn(hit.column) && !hit.column.readonly) {
        options.onLockedCellEditAttempt?.(hit.column);
        void focusActiveCellDom();
        return;
      }
      void options.editController.toggleCheckboxCell({
        rowIndex: hit.rowIndex,
        column: hit.column,
      });
      void focusActiveCellDom();
      return;
    }

    // 点评分的星这类可直接取值的部件：锁定列直接弹解锁确认且不写值；未锁定时写值后仍停在这格。
    if (
      !event.shiftKey &&
      eventTarget &&
      isSourceLockedColumn(hit.column) &&
      options.editController.isClickWriteTarget?.({
        rowIndex: hit.rowIndex,
        column: hit.column,
        target: eventTarget,
      })
    ) {
      event.preventDefault();
      if (event.detail <= 1) options.onLockedCellEditAttempt?.(hit.column);
      void focusActiveCellDom();
      return;
    }

    const clicked =
      !event.shiftKey && eventTarget
        ? options.editController.clickCellValue({
            rowIndex: hit.rowIndex,
            column: hit.column,
            target: eventTarget,
            clickCount: event.detail,
          })
        : null;
    if (clicked) {
      event.preventDefault();
      void clicked;
      void focusActiveCellDom();
      return;
    }

    // 图片列空格子的“选择图片”、文件列的文件名（不能直接打开时）、状态字、+N 与“选择文件”：都打开这一格的弹出列表。
    if (
      !event.shiftKey &&
      reg.editable &&
      !hit.column.readonly &&
      ((hit.column.type === 'image' && eventTarget?.closest('[data-image-add-trigger="true"]')) ||
        (hit.column.type === 'file' && eventTarget?.closest('[data-file-links-trigger="true"]')))
    ) {
      event.preventDefault();
      // 打开浮层前把 DOM 焦点也移到当前格；否则上一格若带着 :focus-visible 会与当前格选区同时亮出两个绿框。
      void focusActiveCellDom();
      if (isSourceLockedColumn(hit.column)) {
        options.onLockedCellEditAttempt?.(hit.column);
        return;
      }
      options.editController.startEdit({
        rowIndex: hit.rowIndex,
        column: hit.column,
      });
      return;
    }

    if (!options.editController.isEditingCell(hit.rowId, hit.columnId)) {
      void focusActiveCellDom();
    }
  }

  function onBodyDoubleClick(event: MouseEvent): void {
    const hit = resolveCellTargetFromEvent(event);
    if (!hit) return;
    if (options.editController.isClickWrittenCell({ rowIndex: hit.rowIndex, column: hit.column })) return;
    const target: GridCellAddress = {
      rowId: hit.rowId,
      columnId: hit.columnId,
      rowIndex: hit.rowIndex,
      columnIndex: hit.columnIndex,
    };
    selectionState.value = selectSingleCell(target);
    if (hit.rowId) options.onOpenCell?.(hit.rowId, hit.columnId);
    if (isSourceLockedColumn(hit.column)) {
      const reg = resolveCellEditorRegistration(options.editorRegistry.value, hit.column.type);
      if (reg.editable && !hit.column.readonly) {
        options.onLockedCellEditAttempt?.(hit.column);
      }
      return;
    }
    options.editController.startEdit({ rowIndex: hit.rowIndex, column: hit.column });
  }

  function startActiveCellEdit(initialText?: string): boolean {
    const active = selectionState.value.active;
    if (!active) return false;
    const column = options.columnById.value.get(active.columnId);
    if (!column) return false;
    if (active.rowId) options.onOpenCell?.(active.rowId, active.columnId);
    const reg = resolveCellEditorRegistration(options.editorRegistry.value, column.type);
    if (reg.interactionMode === 'checkbox-toggle') {
      if (initialText !== undefined) return false;
      options.revealCell(active.rowIndex, active.columnIndex);
      if (isSourceLockedColumn(column) && !column.readonly) {
        options.onLockedCellEditAttempt?.(column);
        return true;
      }
      void options.editController.toggleCheckboxCell({ rowIndex: active.rowIndex, column });
      return true;
    }
    if (isSourceLockedColumn(column)) {
      if (!reg.editable || column.readonly) return false;
      options.revealCell(active.rowIndex, active.columnIndex);
      options.onLockedCellEditAttempt?.(column);
      return true;
    }
    options.revealCell(active.rowIndex, active.columnIndex);
    return options.editController.startEdit({
      rowIndex: active.rowIndex,
      column,
      initialText,
    });
  }

  function restoreSelectionToCommittedCell(
    committed: { readonly rowIndex: number; readonly rowId: string; readonly columnId: string } | null
  ): void {
    if (!committed) return;
    const colIndex = options.columnIndexById.value.get(committed.columnId);
    if (colIndex === undefined) return;
    const active = selectionState.value.active;
    if (active?.rowIndex === committed.rowIndex && active.columnId === committed.columnId) return;
    selectionState.value = selectSingleCell({
      rowId: committed.rowId,
      columnId: committed.columnId,
      rowIndex: committed.rowIndex,
      columnIndex: colIndex,
    });
  }

  async function commitDirectValueAndMove(
    nextValue: JsonValue,
    reason: GridEditCommitReason
  ): Promise<void> {
    const target = options.editController.session.value;
    const committed = await options.editController.commitValue(nextValue);
    if (!committed || !selectionState.value.active) return;
    restoreSelectionToCommittedCell(target);
    advanceSelectionAfterCommit(reason);
  }

  function advanceSelectionAfterCommit(reason: GridEditCommitReason): void {
    if (reason === 'enter' || reason === 'tab' || reason === 'shiftTab') {
      const key = reason === 'enter' ? 'ArrowDown' : 'Tab';
      const shiftKey = reason === 'shiftTab';
      const moved = moveSelectionByKeyboard({
        state: selectionState.value,
        key,
        shiftKey,
        primaryModKey: false,
        rowAxis: options.rowAxis.value,
        columnIds: options.allColumnIds.value,
        viewportHeight: options.geometry.value.viewportHeight,
        rowHeight: options.geometry.value.rowHeight,
        resolveRowId: options.resolveRowIdAt,
      });
      if (moved.handled) {
        selectionState.value = moved.state;
        options.revealCell(moved.revealRowIndex, moved.revealColumnIndex);
      }
      hadGridFocus = true;
      void focusActiveCellDom();
    }
  }

  async function handleEditorCommit(reason: GridEditCommitReason): Promise<void> {
    if (reason === 'blur') {
      commitEditOnBlur();
      return;
    }
    const target = options.editController.session.value;
    const committed = await options.editController.commitEdit();
    if (!committed || !selectionState.value.active) return;
    restoreSelectionToCommittedCell(target);
    advanceSelectionAfterCommit(reason);
  }

  function handleEditorCancel(): void {
    options.editController.cancelEdit();
    hadGridFocus = true;
    void focusActiveCellDom();
  }

  async function handleConflictUseMine(): Promise<void> {
    const resolved = await options.editController.resolveConflictUseMine();
    if (!resolved) return;
    hadGridFocus = true;
    void focusActiveCellDom();
  }

  function handleConflictUseLatest(): void {
    if (!options.editController.resolveConflictUseLatest()) return;
    hadGridFocus = true;
    void focusActiveCellDom();
  }

  function commitEditOnBlur(): void {
    // 冲突尚未由用户二选一前，不得在失焦时静默覆盖对方改动。
    const session = options.editController.session.value;
    if (session && !session.conflict) void options.editController.commitEdit();
  }

  function handleEditorBlurOutside(event: FocusEvent): void {
    const viewport = options.viewportRef.value;
    const nextTarget = event.relatedTarget;
    // 失焦目标为空（如拖动表格自身滚动条）或仍在网格容器内时保持草稿不提交。
    if (nextTarget === null) return;
    if (viewport && nextTarget instanceof Node && viewport.contains(nextTarget)) return;
    commitEditOnBlur();
  }

  function isGridShortcutBlocked(event: KeyboardEvent): boolean {
    if (event.isComposing || event.key === 'Process' || event.keyCode === 229) return true;
    if (options.editController.session.value !== null) return true;
    if (
      isEditableEventTarget(event.target)
    ) {
      return true;
    }
    if (typeof window !== 'undefined' && isModalOverlayOpen()) return true;
    return false;
  }

  function onViewportKeydown(event: KeyboardEvent): void {
    // 模态层（如编辑浮层里打开的大图）盖在表格上时，焦点仍可能留在格子里。按键归模态层：
    // Esc 由浮层栈交给它关闭，表格不能顺带取消编辑，否则大图会随编辑浮层一起卸载，缩回过渡也播不完。
    if (event.defaultPrevented || isModalOverlayOpen()) return;
    const primaryModKey = event.metaKey || event.ctrlKey;
    if (
      primaryModKey &&
      !event.altKey &&
      !event.shiftKey &&
      event.key.toLowerCase() === 'f' &&
      options.onFindRequested
    ) {
      event.preventDefault();
      options.onFindRequested();
      return;
    }

    if (options.rowCount.value <= 0 || options.allColumnIds.value.length === 0) return;

    const offscreenSession = options.editController.session.value;
    if (offscreenSession) {
      if (event.isComposing || event.key === 'Process' || event.keyCode === 229) {
        return;
      }
      if (event.key === 'Escape') {
        event.preventDefault();
        handleEditorCancel();
        return;
      }
      if (
        event.key === 'Enter' &&
        !event.shiftKey &&
        !event.ctrlKey &&
        !event.metaKey &&
        !event.altKey
      ) {
        event.preventDefault();
        options.revealCell(
          offscreenSession.rowIndex,
          selectionState.value.active?.columnIndex ?? 0
        );
        void handleEditorCommit('enter');
        return;
      }
    }

    const hasSelection = selectionBounds.value !== null;
    if (primaryModKey && !event.altKey && !event.shiftKey) {
      const lowerKey = event.key.toLowerCase();
      if (lowerKey === 'a') {
        event.preventDefault();
        selectionState.value = selectAllCells({
          state: selectionState.value,
          rowCount: options.rowCount.value,
          columnIds: options.allColumnIds.value,
          resolveRowId: options.resolveRowIdAt,
        });
        return;
      }
      if (hasSelection && lowerKey === 'c' && options.onCopyRequested) {
        event.preventDefault();
        options.onCopyRequested();
        return;
      }
      if (hasSelection && lowerKey === 'x' && options.onCutRequested && !offscreenSession) {
        event.preventDefault();
        options.onCutRequested();
        return;
      }
      if (
        hasSelection && lowerKey === 'd' && !isGridShortcutBlocked(event) && options.onFillDownRequested
      ) {
        event.preventDefault();
        options.onFillDownRequested();
        return;
      }
      if (lowerKey === 'e' && !isGridShortcutBlocked(event) && options.onOpenRowDetailRequested) {
        const active = selectionState.value.active;
        const rowId = active ? (active.rowId ?? options.resolveRowIdAt(active.rowIndex)) : null;
        if (active && rowId) {
          event.preventDefault();
          options.onOpenRowDetailRequested(active.rowIndex, rowId);
          return;
        }
      }
    }

    if (
      hasSelection &&
      !offscreenSession &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.altKey &&
      !event.shiftKey &&
      !event.isComposing &&
      (event.key === 'Delete' || event.key === 'Backspace') &&
      options.onClearRequested
    ) {
      event.preventDefault();
      options.onClearRequested();
      return;
    }

    if (
      event.key === 'Enter' &&
      event.shiftKey &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.altKey &&
      !isGridShortcutBlocked(event)
    ) {
      if (options.onInsertRowBelowRequested) {
        event.preventDefault();
        options.onInsertRowBelowRequested();
      }
      return;
    }

    if (
      !event.shiftKey &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.altKey &&
      !event.isComposing &&
      (event.key === 'Enter' || event.key === 'F2')
    ) {
      if (startActiveCellEdit()) {
        event.preventDefault();
      }
      return;
    }

    // 勾选格空格直接切换勾选；非勾选格空格打开当前记录详情。
    if (
      !offscreenSession &&
      event.key === ' ' &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.altKey &&
      !event.shiftKey &&
      !event.isComposing
    ) {
      const active = selectionState.value.active;
      const column = active ? options.columnById.value.get(active.columnId) : undefined;
      if (active && column) {
        const mode = resolveCellEditorRegistration(
          options.editorRegistry.value,
          column.type
        ).interactionMode;
        if (mode === 'checkbox-toggle') {
          event.preventDefault();
          if (isSourceLockedColumn(column) && !column.readonly) {
            options.onLockedCellEditAttempt?.(column);
            return;
          }
          void options.editController.toggleCheckboxCell({ rowIndex: active.rowIndex, column });
          return;
        }
        const rowId = active.rowId ?? options.resolveRowIdAt(active.rowIndex);
        if (rowId && options.onOpenRowDetailRequested) {
          event.preventDefault();
          options.onOpenRowDetailRequested(active.rowIndex, rowId);
          return;
        }
      }
    }

    if (isImeStartKey({ isComposing: event.isComposing, key: event.key, keyCode: event.keyCode })) {
      startActiveCellEdit('');
      return;
    }

    if (
      isDirectTypeStartKey({
        key: event.key,
        ctrlKey: event.ctrlKey,
        metaKey: event.metaKey,
        altKey: event.altKey,
        isComposing: event.isComposing,
      })
    ) {
      if (startActiveCellEdit(event.key)) {
        event.preventDefault();
      }
      return;
    }

    if (event.altKey) return;

    const result = moveSelectionByKeyboard({
      state: selectionState.value,
      key: event.key,
      shiftKey: event.shiftKey,
      primaryModKey: event.metaKey || event.ctrlKey,
      rowAxis: options.rowAxis.value,
      columnIds: options.allColumnIds.value,
      viewportHeight: options.geometry.value.viewportHeight,
      rowHeight: options.geometry.value.rowHeight,
      resolveRowId: options.resolveRowIdAt,
    });
    if (!result.handled) return;

    event.preventDefault();
    selectionState.value = result.state;
    options.revealCell(result.revealRowIndex, result.revealColumnIndex);
    hadGridFocus = true;
    void focusActiveCellDom();
  }

  function stepRow(action: RowKeyboardStepAction): number {
    const axis = options.rowAxis.value;
    const columnIds = options.allColumnIds.value;
    if (axis.count <= 0 || columnIds.length === 0) return -1;
    const active = selectionState.value.active;
    const currentColIdx = active?.columnIndex ?? 0;
    const currentColId = columnIds[currentColIdx] ?? columnIds[0];
    const nextRow = axis.flatIndexOf(stepRowIndexByKeyboard(
      active ? axis.ordinalOf(active.rowIndex) : 0,
      axis.count,
      options.geometry.value.viewportHeight,
      options.geometry.value.rowHeight,
      action
    ));
    selectionState.value = selectSingleCell({
      rowId: options.resolveRowIdAt(nextRow),
      columnId: currentColId,
      rowIndex: nextRow,
      columnIndex: currentColIdx,
    });
    options.revealCell(nextRow, currentColIdx);
    return nextRow;
  }

  function scrollToRow(rowIndex: number, preferredRowId?: string): void {
    const count = options.rowCount.value;
    if (count <= 0) return;
    const target = clamp(Math.floor(rowIndex), 0, count - 1);
    const columnIds = options.allColumnIds.value;
    const currentColIdx = selectionState.value.active?.columnIndex ?? 0;
    const currentColId = columnIds[currentColIdx] ?? columnIds[0];
    if (currentColId) {
      selectionState.value = selectSingleCell({
        rowId: preferredRowId ?? options.resolveRowIdAt(target),
        columnId: currentColId,
        rowIndex: target,
        columnIndex: currentColIdx,
      });
    }
    options.applyLogicalScrollTop(rowBoundsAtIndex(options.geometry.value, target).top);
  }

  function selectCellAt(rowIndex: number, columnIndex: number, preferredRowId?: string): void {
    const count = options.rowCount.value;
    const columnId = options.allColumnIds.value[columnIndex];
    if (count <= 0 || !columnId) return;
    const target = clamp(Math.floor(rowIndex), 0, count - 1);
    selectionState.value = selectSingleCell({
      rowId: preferredRowId ?? options.resolveRowIdAt(target),
      columnId,
      rowIndex: target,
      columnIndex,
    });
    options.revealCell(target, columnIndex);
    hadGridFocus = true;
    void focusActiveCellDom();
  }

  function selectRowForMenu(rowIndex: number, rowId: string): void {
    const bounds = selectionBounds.value;
    if (bounds && bounds.rowCount > 1 && rowIndex >= bounds.startRow && rowIndex <= bounds.endRow) {
      return;
    }
    const firstColId = options.allColumnIds.value[0];
    if (!firstColId) return;
    selectionState.value = selectSingleCell({
      rowId,
      columnId: firstColId,
      rowIndex,
      columnIndex: 0,
    });
  }

  function isGridCellActive(rowIndex: number, rowId: string | null, columnId: string): boolean {
    return isCellActive(selectionState.value, rowIndex, rowId, columnId);
  }

  function isGridCellSelected(
    rowIndex: number,
    rowId: string | null,
    columnId: string,
    columnIndex: number
  ): boolean {
    return isCellSelected(
      selectionState.value,
      rowIndex,
      rowId,
      columnId,
      columnIndex,
      selectionBounds.value
    );
  }

  return {
    selectionState,
    selectionBounds,
    isActiveCellMounted,
    resetSelection,
    dismissCellSelection,
    selectRangeBounds,
    revealRange,
    selectCellAt,
    selectRowForMenu,
    prepareWindowSelection,
    adoptGroupCollapse,
    moveSelectionRows,
    focusActiveCellDom,
    onViewportFocusIn,
    onViewportFocusOut,
    onBodyMouseDown,
    onBodyDoubleClick,
    onViewportKeydown,
    handleEditorCommit,
    commitDirectValueAndMove,
    handleEditorCancel,
    handleConflictUseMine,
    handleConflictUseLatest,
    handleEditorBlurOutside,
    stepRow,
    scrollToRow,
    isGridCellActive,
    isGridCellSelected,
  };
}

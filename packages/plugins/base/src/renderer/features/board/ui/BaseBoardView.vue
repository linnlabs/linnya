<script setup lang="ts">
import { isEditableEventTarget } from '../../../shared/functions/isEditableEventTarget';
import type { BaseWindowRow } from '@plugin/base/shared';
import {
  BOARD_CLASSES,
  BOARD_LANES_PROPERTY,
  BaseButton,
  CustomSelect,
  DropdownTransition,
  IconButton,
  NotificationBar,
  createPointAnchor,
  rendererUiOverlayLayer,
  useAnchoredPosition,
  useEscapeLayer,
  type CustomSelectClassNames,
  type CustomSelectOption,
} from '@linnya/renderer-ui';
import { CloseIcon } from '@linnya/renderer-ui/icons';
import {
  computed,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  shallowRef,
  watch,
  type CSSProperties,
} from 'vue';
import {
  BaseTaskActionDialogs,
  DEFAULT_GRID_CELL_EDITOR_REGISTRY,
  countFilterConditions,
  executeRecordRowAction,
  formatGridMessage,
  formatTaskMessage,
  makeGroupCollapseSessionKey,
  readRememberedCollapsedGroupKeys,
  resolveCellEditorRegistration,
  resolveOptionColorTokens,
  resolveRowActionAvailability,
  resolveVisibleCardFields,
  useFloatingNoticeLift,
  useGridFind,
  useGridTasks,
  useTableUndoHistory,
  writeRememberedCollapsedGroupKeys,
  type BaseGridColumn,
  type BaseGridTableSource,
  type BaseGridTaskActionRequest,
  type GridCellEditorRegistry,
  type GridGroupSection,
  type GridOptionColor,
  type GridRecordActionId,
  type GridTranslateFn,
} from '../../grid';
import {
  defaultBoardTranslate,
  formatBoardMessage,
  type BoardMessageKey,
} from '../definitions/boardMessages';
import type { BaseBoardExposedHandle, BaseBoardLane as BaseBoardLaneModel } from '../definitions/boardTypes';
import { useBoardDrag } from '../orchestration/useBoardDrag';
import { useBoardRuntime } from '../orchestration/useBoardRuntime';
import BaseBoardConfigBar from './BaseBoardConfigBar.vue';
import BaseBoardLane from './BaseBoardLane.vue';
import { getLaneDotIcon } from './boardLaneDotIcon';

const props = withDefaults(
  defineProps<{
    table: BaseGridTableSource;
    columns: readonly BaseGridColumn[];
    groupColumnId?: string | null;
    collapsedGroupKeys?: readonly string[];
    cardColumnIds?: readonly string[];
    editorRegistry?: GridCellEditorRegistry;
    prefetchEnabled?: boolean;
    showConfigBar?: boolean;
    /** 表格页底部的 Agent 审阅条；卡片操作提示与它放不开时抬到它上方。 */
    bottomOverlay?: HTMLElement | null;
    translate?: GridTranslateFn;
  }>(),
  {
    groupColumnId: undefined,
    collapsedGroupKeys: undefined,
    cardColumnIds: undefined,
    editorRegistry: () => DEFAULT_GRID_CELL_EDITOR_REGISTRY,
    prefetchEnabled: true,
    showConfigBar: true,
    bottomOverlay: null,
    translate: defaultBoardTranslate,
  }
);

// 卡片操作提示与表格页的 Agent 审阅条同在底部：放不开时提示抬到审阅条上方（规则见 grid 的 floatingNoticeLift）。
const noticeLayer = shallowRef<HTMLElement | null>(null);
useFloatingNoticeLift({ review: () => props.bottomOverlay, layer: () => noticeLayer.value });

const emit = defineEmits<{
  openRowDetail: [rowId: string];
  'update:groupColumnId': [columnId: string];
  'update:cardColumnIds': [columnIds: readonly string[]];
  'update:collapsedGroupKeys': [keys: readonly string[]];
  taskAction: [request: BaseGridTaskActionRequest];
  clearFilter: [];
}>();

function tBoard(
  key: BoardMessageKey,
  params?: Readonly<Record<string, string | number>>
): string {
  return formatBoardMessage(props.translate, key, params);
}

const scrollHostRef = ref<HTMLElement | null>(null);
const canScrollLeft = ref(false);
const canScrollRight = ref(false);
const laneRefs = new Map<string, InstanceType<typeof BaseBoardLane>>();
let scrollHostObserver: ResizeObserver | null = null;

function setLaneRef(keyId: string, instance: unknown): void {
  if (instance && typeof instance === 'object') {
    laneRefs.set(keyId, instance as InstanceType<typeof BaseBoardLane>);
  } else {
    laneRefs.delete(keyId);
  }
}

const undoHistory = useTableUndoHistory({
  containerId: computed(() => props.table.containerId),
  source: computed(() => props.table.source),
  translate: computed(() => props.translate),
  onAfterApply: ({ removedColumnId }) => {
    if (removedColumnId && props.columns.some(col => col.id === removedColumnId)) return;
    void runtime.reloadBoard();
  },
});

const runtime = useBoardRuntime({
  table: computed(() => props.table),
  columns: computed(() => props.columns),
  groupColumnId: computed(() => props.groupColumnId ?? props.table.groupColumnId),
  cardColumnIds: computed(() => props.cardColumnIds),
  prefetchEnabled: computed(() => props.prefetchEnabled),
  translate: computed(() => props.translate),
  onRecordUndoStep: step => undoHistory.recordStep(step),
});

const tasks = useGridTasks({
  table: computed(() => props.table),
  translate: computed(() => props.translate),
  onEmitAction: req => emit('taskAction', req),
  onActionCommitted: () => {
    void runtime.reloadBoard();
  },
});

const collapsedLaneKeys = ref<ReadonlySet<string>>(new Set());

const laneCollapseSessionKey = computed<string | null>(() => {
  const colId = runtime.activeGroupColumn.value?.id;
  if (!colId) return null;
  const viewId = props.table.viewId ?? props.table.source.layoutTarget?.viewId ?? null;
  return makeGroupCollapseSessionKey({
    containerId: props.table.containerId,
    viewId: viewId ? `board:${viewId}` : 'board',
    groupColumnId: colId,
  });
});

watch(
  [laneCollapseSessionKey, () => props.collapsedGroupKeys],
  ([sessionKey, external]) => {
    if (external !== undefined) {
      collapsedLaneKeys.value = new Set(external);
      return;
    }
    collapsedLaneKeys.value = sessionKey ? readRememberedCollapsedGroupKeys(sessionKey) : new Set();
  },
  { immediate: true, deep: true }
);

function isLaneCollapsed(laneKeyId: string): boolean {
  return collapsedLaneKeys.value.has(laneKeyId);
}

function setLaneCollapsed(laneKeyId: string, collapsed: boolean): void {
  const current = collapsedLaneKeys.value;
  if (current.has(laneKeyId) === collapsed) return;
  const next = new Set(current);
  if (collapsed) next.add(laneKeyId);
  else next.delete(laneKeyId);
  collapsedLaneKeys.value = next;
  if (laneCollapseSessionKey.value) {
    writeRememberedCollapsedGroupKeys(laneCollapseSessionKey.value, next);
  }
  emit('update:collapsedGroupKeys', Array.from(next));
  void nextTick(updateScrollFades);
}

function toggleLaneCollapsed(laneKeyId: string): void {
  setLaneCollapsed(laneKeyId, !isLaneCollapsed(laneKeyId));
}

const boardGridStyle = computed<CSSProperties>(() => {
  const lanes = runtime.lanes.value;
  let expandedCount = 0;
  let collapsedCount = 0;
  const tracks = lanes.map(lane => {
    if (isLaneCollapsed(lane.keyId)) {
      collapsedCount += 1;
      return '44px';
    }
    expandedCount += 1;
    return 'minmax(220px, 1fr)';
  });
  const minWidthPx =
    expandedCount * 220 + collapsedCount * 44 + Math.max(0, lanes.length - 1) * 16 + 32;
  return {
    [BOARD_LANES_PROPERTY]: lanes.length,
    gridTemplateColumns: tracks.join(' '),
    minWidth: `${minWidthPx}px`,
  };
});

const boardGroupSections = computed<readonly GridGroupSection[]>(() => {
  let cursor = 0;
  let dataCursor = 0;
  return runtime.lanes.value.map((lane, groupIndex) => {
    const collapsed = isLaneCollapsed(lane.keyId);
    const headerFlatIndex = cursor;
    const dataStartIndex = dataCursor;
    const firstDataFlatIndex = cursor + 1;
    const endFlatIndex = headerFlatIndex + lane.count;
    cursor = endFlatIndex + 1;
    dataCursor += Math.max(0, lane.count);
    return {
      groupIndex,
      key: lane.key,
      keyId: lane.keyId,
      label: lane.name,
      count: lane.count,
      visibleDataCount: collapsed ? 0 : lane.count,
      collapsed,
      headerFlatIndex,
      dataStartIndex,
      firstDataFlatIndex,
      endFlatIndex,
    };
  });
});

function scrollLaneIntoHorizontalView(laneKeyId: string): void {
  const host = scrollHostRef.value;
  if (!host) return;
  const laneEl = Array.from(host.querySelectorAll<HTMLElement>('[data-board-lane-key]')).find(
    el => el.getAttribute('data-board-lane-key') === laneKeyId
  );
  if (!laneEl) return;
  const hostRect = host.getBoundingClientRect();
  const laneRect = laneEl.getBoundingClientRect();
  if (laneRect.left < hostRect.left) {
    host.scrollLeft = Math.max(0, host.scrollLeft - (hostRect.left - laneRect.left) - 16);
    updateScrollFades();
  } else if (laneRect.right > hostRect.right) {
    host.scrollLeft += laneRect.right - hostRect.right + 16;
    updateScrollFades();
  }
}

const boardFind = useGridFind({
  source: computed(() => props.table.source),
  containerId: computed(() => props.table.containerId),
  filter: computed(() => props.table.filter),
  sorts: computed(() => props.table.sorts ?? []),
  resolvedColumns: computed(() => props.columns),
  isGrouped: computed(() => Boolean(runtime.activeGroupColumn.value)),
  groupColumnId: computed(() => runtime.activeGroupColumn.value?.id),
  groupSections: boardGroupSections,
  expandGroup: keyId => setLaneCollapsed(keyId, false),
  scrollToFlatRow: () => {},
  onJumpToMatch: match => {
    if (!match.groupKeyId) return;
    if (isLaneCollapsed(match.groupKeyId)) {
      setLaneCollapsed(match.groupKeyId, false);
    }
    scrollLaneIntoHorizontalView(match.groupKeyId);
    void nextTick(() => {
      laneRefs.get(match.groupKeyId!)?.scrollToCard(match.rowIndexInGroup);
    });
  },
});


function onBoardRootKeydown(event: KeyboardEvent): void {
  if (event.defaultPrevented) return;
  const mod = event.metaKey || event.ctrlKey;
  if (!mod || event.altKey) return;
  const lowerKey = event.key.toLowerCase();
  if (!event.shiftKey && lowerKey === 'f') {
    event.preventDefault();
    boardFind.openFind();
    return;
  }
  if (isEditableEventTarget(event.target)) return;
  if (lowerKey === 'z') {
    event.preventDefault();
    if (event.shiftKey) void undoHistory.redo();
    else void undoHistory.undo();
    return;
  }
  if (event.ctrlKey && !event.metaKey && !event.shiftKey && lowerKey === 'y') {
    event.preventDefault();
    void undoHistory.redo();
  }
}

const hasActiveFilter = computed(() => countFilterConditions(props.table.filter) > 0);
const isFilteredEmptyBoard = computed(
  () =>
    hasActiveFilter.value &&
    !runtime.loading.value &&
    runtime.lanes.value.length > 0 &&
    runtime.lanes.value.every(lane => lane.count === 0)
);

const activeNotice = computed<{ readonly text: string; readonly isError: boolean } | null>(() => {
  if (tasks.taskNotice.value) {
    return { text: tasks.taskNotice.value.text, isError: tasks.taskNotice.value.isError };
  }
  if (undoHistory.notice.value) {
    return { text: undoHistory.notice.value, isError: undoHistory.noticeIsError.value };
  }
  if (runtime.notice.value) {
    return { text: runtime.notice.value, isError: runtime.noticeIsError.value };
  }
  return null;
});

function clearActiveNotice(): void {
  tasks.clearNotice();
  undoHistory.clearNotice();
  runtime.clearNotice();
}

async function handleCreateCardInLane(lane: BaseBoardLaneModel, title: string): Promise<void> {
  const created = await runtime.createCardInLane({ lane, title });
  if (!created) return;
  await nextTick();
  const updatedLane = runtime.lanes.value.find(item => item.keyId === lane.keyId);
  if (updatedLane && updatedLane.count > 0) {
    laneRefs.get(lane.keyId)?.scrollToCard(updatedLane.count - 1);
  }
}

function updateScrollFades(): void {
  const host = scrollHostRef.value;
  if (!host) {
    canScrollLeft.value = false;
    canScrollRight.value = false;
    return;
  }
  canScrollLeft.value = host.scrollLeft > 2;
  canScrollRight.value = host.scrollWidth - host.clientWidth - host.scrollLeft > 2;
}

const dragController = useBoardDrag({
  scrollHostRef,
  onUpdateScrollFades: updateScrollFades,
  onDrop: state => {
    const targetLane = runtime.lanes.value.find(l => l.keyId === state.dropLaneKeyId);
    if (!targetLane) return;
    void runtime.moveCardToLane({
      row: state.row,
      sourceLaneKeyId: state.sourceLaneKeyId,
      sourceIndex: state.sourceIndex,
      targetLaneKey: targetLane.key,
      targetLaneKeyId: targetLane.keyId,
      ...(state.dropCardIndex !== null
        ? { targetIndex: state.dropCardIndex, placement: state.dropPlacement }
        : {}),
    });
  },
});

const CARD_MENU_CLASS_NAMES: CustomSelectClassNames = Object.freeze({
  options: 'base-grid__action-menu-options',
});

// 卡片更多菜单与右键菜单（核心记录动作与网格/画廊/详情对齐，再衔接看板移列与任务动作）。
const cardMenu = ref<{
  readonly row: BaseWindowRow;
  readonly currentLaneKeyId: string;
  readonly anchorEl: HTMLElement | null;
  readonly point: { readonly x: number; readonly y: number } | null;
} | null>(null);
const cardMenuRef = ref<HTMLElement | null>(null);
const retainedCardMenuAnchor = shallowRef<HTMLElement | null>(null);
let lastCardMenuFocusTarget: HTMLElement | null = null;
watch(
  cardMenu,
  (menu, prev) => {
    if (menu && !prev) {
      retainedCardMenuAnchor.value = menu.anchorEl;
      lastCardMenuFocusTarget =
        menu.anchorEl ??
        (typeof document !== 'undefined' && document.activeElement instanceof HTMLElement
          ? document.activeElement
          : null);
    } else if (menu) {
      retainedCardMenuAnchor.value = menu.anchorEl;
      if (menu.anchorEl) lastCardMenuFocusTarget = menu.anchorEl;
    }
  },
  { flush: 'sync', immediate: true }
);
const cardMenuOpen = computed(() => cardMenu.value !== null);
const cardMenuAnchorTarget = computed(() => {
  const menu = cardMenu.value;
  if (!menu) return null;
  if (menu.anchorEl) return menu.anchorEl;
  if (menu.point) return createPointAnchor(menu.point.x, menu.point.y);
  return null;
});
const { style: cardMenuAnchoredStyle } = useAnchoredPosition({
  anchor: cardMenuAnchorTarget,
  floating: cardMenuRef,
  open: cardMenuOpen,
  placement: computed(() => ({
    align: cardMenu.value?.anchorEl ? ('end' as const) : ('start' as const),
    side: 'bottom' as const,
    gap: 8,
    viewportMargin: 8,
  })),
});
const cardMenuStyle = computed<CSSProperties>(() => ({
  ...cardMenuAnchoredStyle.value,
  zIndex: rendererUiOverlayLayer('portalMenu'),
}));

const rowActionAvailability = computed(() =>
  resolveRowActionAvailability(props.table.source.operations)
);

const cardMenuOptions = computed<readonly CustomSelectOption<string>[]>(() => {
  const active = cardMenu.value;
  if (!active) return [];

  // 任务审核、放回待办与取消入口仅在卡片菜单里按端口动作状态呈现；危险操作（移入回收站、取消任务）按规范固定在最后一组。
  const taskState = tasks.getRowState(active.row);
  const taskItems: CustomSelectOption<string>[] = [];
  const dangerItems: CustomSelectOption<string>[] = [];
  const approveAction = taskState?.actions.approve;
  const returnAction = taskState?.actions.return;
  const reclaimAction = taskState?.actions.reclaim;
  const cancelAction = taskState?.actions.cancel;
  if (approveAction?.visible) {
    taskItems.push({
      value: 'task:approve',
      text: formatTaskMessage(props.translate, 'base.grid.task.actionApprove'),
      ...(taskState?.reviewOutputs?.changedDocumentIds.length
        ? { description: formatTaskMessage(props.translate, 'base.grid.task.outputChanged') }
        : {}),
      disabled: approveAction.disabled,
      ...(approveAction.disabled && approveAction.disabledReason
        ? { disabledReason: approveAction.disabledReason }
        : {}),
    });
  }
  // “通过并写意见”紧跟“通过”：一键通过不变，想留一句话的人走这一项。
  if (approveAction?.visible) {
    taskItems.push({
      value: 'task:approveWithNote',
      text: formatTaskMessage(props.translate, 'base.grid.task.actionApproveWithNote'),
      disabled: approveAction.disabled,
      ...(approveAction.disabled && approveAction.disabledReason
        ? { disabledReason: approveAction.disabledReason }
        : {}),
    });
  }
  if (returnAction?.visible) {
    taskItems.push({
      value: 'task:return',
      text: formatTaskMessage(props.translate, 'base.grid.task.actionReturn'),
      variant: 'warning',
      disabled: returnAction.disabled,
      ...(returnAction.disabled && returnAction.disabledReason
        ? { disabledReason: returnAction.disabledReason }
        : {}),
    });
  }

  // 看板可按任意单选字段分组，不一定是状态，所以入口叫“移到”；分组多时平铺会把菜单撑得很长，收进一个子菜单。
  // 子项 value 仍是 move:<分组键>，选中后的处理和平铺时一致。
  const moveTargets: CustomSelectOption<string>[] = runtime.lanes.value
    .filter(lane => lane.keyId !== active.currentLaneKeyId)
    .map(lane => ({
      value: `move:${lane.keyId}`,
      text: lane.name,
      // “未设置”分组没有颜色，不画色点，和分组标题一致。
      ...(lane.isEmpty
        ? {}
        : {
            iconComponent: getLaneDotIcon(
              resolveOptionColorTokens((lane.color as GridOptionColor | null) ?? undefined).dot
            ),
          }),
    }));
  const moves: CustomSelectOption<string>[] =
    moveTargets.length > 0
      ? [{ value: 'move', text: tBoard('base.board.moveTo'), children: moveTargets }]
      : [];

  const recordItems: CustomSelectOption<string>[] = [
    {
      value: 'action:detail',
      text: formatGridMessage(props.translate, 'base.grid.row.menuOpenDetail'),
      className: 'base-grid__menu-opt--row-open-detail',
    },
  ];
  if (rowActionAvailability.value.canDuplicate) {
    recordItems.push({
      value: 'record:duplicate',
      text: formatGridMessage(props.translate, 'base.grid.row.menuDuplicate'),
      className: 'base-grid__menu-opt--row-duplicate',
    });
  }
  if (rowActionAvailability.value.canInsertBelow) {
    recordItems.push({
      value: 'record:insertBelow',
      text: formatGridMessage(props.translate, 'base.grid.row.menuInsertBelow'),
      className: 'base-grid__menu-opt--row-insert-below',
    });
  }

  if (rowActionAvailability.value.canDelete) {
    dangerItems.push({
      value: 'record:delete',
      text: formatGridMessage(props.translate, 'base.grid.row.menuMoveToTrash'),
      variant: 'danger',
      className: 'base-grid__menu-opt--row-delete',
    });
  }
  if (reclaimAction?.visible) {
    taskItems.push({
      value: 'task:reclaim',
      text: formatTaskMessage(props.translate, 'base.grid.task.actionReclaim'),
      disabled: reclaimAction.disabled,
      ...(reclaimAction.disabled && reclaimAction.disabledReason
        ? { disabledReason: reclaimAction.disabledReason }
        : {}),
    });
  }
  if (cancelAction?.visible) {
    dangerItems.push({
      value: 'task:cancel',
      text: formatTaskMessage(props.translate, 'base.grid.task.actionCancelTask'),
      variant: 'danger',
      disabled: cancelAction.disabled,
      ...(cancelAction.disabled && cancelAction.disabledReason
        ? { disabledReason: cancelAction.disabledReason }
        : {}),
    });
  }

  const sections: CustomSelectOption<string>[][] = [];
  sections.push(recordItems);
  if (moves.length > 0) sections.push(moves);
  if (taskItems.length > 0) sections.push(taskItems);
  if (dangerItems.length > 0) sections.push(dangerItems);

  const flat: CustomSelectOption<string>[] = [];
  sections.forEach((section, index) => {
    if (index > 0) flat.push({ isSeparator: true });
    flat.push(...section);
  });
  return flat;
});

async function runRecordAction(
  record: { readonly rowId: string; readonly version: number },
  action: GridRecordActionId,
  laneKeyId?: string
): Promise<string | null> {
  let insertCells: Record<string, string | null> | undefined;
  if (action === 'insertBelow' && laneKeyId !== undefined) {
    const groupCol = runtime.activeGroupColumn.value;
    const lane = runtime.lanes.value.find(item => item.keyId === laneKeyId);
    if (groupCol && lane && typeof lane.key === 'string') {
      insertCells = { [groupCol.id]: lane.key };
    }
  }
  const res = await executeRecordRowAction({
    containerId: props.table.containerId,
    operations: props.table.source.operations,
    record,
    action,
    insertCells,
    translate: props.translate,
  });
  if (!res.ok) {
    runtime.noticeIsError.value = true;
    runtime.notice.value = res.message;
    return null;
  }
  void runtime.reloadBoard();
  return res.createdRowId;
}

function openCardMenu(event: MouseEvent, row: BaseWindowRow, laneKeyId: string): void {
  const trigger = event.currentTarget instanceof HTMLElement ? event.currentTarget : null;
  if (!trigger) return;
  if (cardMenu.value?.row.rowId === row.rowId && cardMenu.value.anchorEl === trigger) {
    cardMenu.value = null;
    return;
  }
  cardMenu.value = { row, currentLaneKeyId: laneKeyId, anchorEl: trigger, point: null };
}

function openCardContextMenu(event: MouseEvent, row: BaseWindowRow, laneKeyId: string): void {
  cardMenu.value = {
    row,
    currentLaneKeyId: laneKeyId,
    anchorEl: null,
    point: { x: event.clientX, y: event.clientY },
  };
}

function closeCardMenu(): void {
  cardMenu.value = null;
}

function closeCardMenuAndRestoreFocus(): void {
  const target = cardMenu.value?.anchorEl ?? lastCardMenuFocusTarget;
  cardMenu.value = null;
  if (target?.isConnected) {
    void nextTick(() => target.focus({ preventScroll: true }));
  }
}

useEscapeLayer({
  active: cardMenuOpen,
  onEscape: event => {
    event.preventDefault();
    event.stopPropagation();
    closeCardMenuAndRestoreFocus();
  },
});

function handleCardMenuSelect(value: string | null): void {
  const active = cardMenu.value;
  cardMenu.value = null;
  if (!active || value === null) return;
  if (value === 'task:approve') {
    tasks.requestHumanAction(active.row, 'approve');
    return;
  }
  if (value === 'task:approveWithNote') {
    tasks.requestHumanAction(active.row, 'approveWithNote', active.anchorEl);
    return;
  }
  if (value === 'task:return') {
    tasks.requestHumanAction(active.row, 'return', active.anchorEl);
    return;
  }
  if (value === 'task:reclaim' || value === 'task:cancel') {
    tasks.requestHumanAction(active.row, value === 'task:reclaim' ? 'reclaim' : 'cancel');
    return;
  }
  if (value === 'action:detail') {
    emit('openRowDetail', active.row.rowId);
    return;
  }
  if (value === 'record:duplicate') {
    void runRecordAction(active.row, 'duplicate', active.currentLaneKeyId);
    return;
  }
  if (value === 'record:insertBelow') {
    void runRecordAction(active.row, 'insertBelow', active.currentLaneKeyId);
    return;
  }
  if (value === 'record:delete') {
    void runRecordAction(active.row, 'delete', active.currentLaneKeyId);
    return;
  }
  if (value.startsWith('move:')) {
    const targetLaneKeyId = value.slice('move:'.length);
    const targetLane = runtime.lanes.value.find(l => l.keyId === targetLaneKeyId);
    if (!targetLane) return;
    void runtime.moveCardToLane({
      row: active.row,
      sourceLaneKeyId: active.currentLaneKeyId,
      targetLaneKey: targetLane.key,
      targetLaneKeyId: targetLane.keyId,
    });
  }
}

function navigateCard(
  laneIndex: number,
  cardIndex: number,
  direction: 'up' | 'down' | 'left' | 'right'
): void {
  const lanes = runtime.lanes.value;
  const currentLane = lanes[laneIndex];
  if (!currentLane) return;

  if (direction === 'up' || direction === 'down') {
    const nextIdx = direction === 'down' ? cardIndex + 1 : cardIndex - 1;
    if (nextIdx < 0 || nextIdx >= currentLane.count) return;
    const laneComp = laneRefs.get(currentLane.keyId);
    laneComp?.scrollToCard(nextIdx);
    void nextTick(() => {
      laneComp?.focusCardAt(nextIdx);
    });
    return;
  }

  const step = direction === 'right' ? 1 : -1;
  for (let i = laneIndex + step; i >= 0 && i < lanes.length; i += step) {
    const candidate = lanes[i];
    if (candidate.count === 0) continue;
    const targetIdx = Math.min(cardIndex, candidate.count - 1);
    const laneComp = laneRefs.get(candidate.keyId);
    laneComp?.scrollToCard(targetIdx);
    void nextTick(() => {
      laneComp?.focusCardAt(targetIdx);
    });
    return;
  }
}

function formatFloatingTitle(row: BaseWindowRow): string {
  const col = runtime.titleColumn.value;
  if (!col) return row.rowId;
  const reg = resolveCellEditorRegistration(props.editorRegistry, col.type);
  const text = reg
    .formatDisplay(row.cells[col.id], {
      column: col,
      presentationText: row.presentation?.[col.id]?.text,
      translate: props.translate,
    })
    .trim();
  return text || tBoard('base.board.emptyCardTitle');
}

function formatFloatingMeta(row: BaseWindowRow): string {
  const { visible } = resolveVisibleCardFields({
    row,
    columns: runtime.cardColumns.value,
    editorRegistry: props.editorRegistry,
    translate: props.translate,
    maxFields: 2,
  });
  const parts: string[] = [];
  for (const col of visible) {
    const reg = resolveCellEditorRegistration(props.editorRegistry, col.type);
    const text = reg
      .formatDisplay(row.cells[col.id], {
        column: col,
        presentationText: row.presentation?.[col.id]?.text,
        translate: props.translate,
      })
      .trim();
    if (text) parts.push(`${col.label}: ${text}`);
  }
  return parts.join(' · ');
}

const exposedHandle: BaseBoardExposedHandle = {
  scrollLaneToCard(laneKeyId, cardIndex) {
    laneRefs.get(laneKeyId)?.scrollToCard(cardIndex);
  },
  scrollLaneToFraction(laneKeyId, fraction) {
    laneRefs.get(laneKeyId)?.scrollToFraction(fraction);
  },
  isAllVisibleLanesLoaded: () => runtime.isAllVisibleLanesLoaded(),
  getLaneMetrics: () =>
    runtime.lanes.value
      .map(lane => laneRefs.get(lane.keyId)?.getMetrics())
      .filter((item): item is NonNullable<typeof item> => Boolean(item)),
  getLanes: () => runtime.lanes.value,
  getVisibleRowGroups() {
    const columnId = runtime.activeGroupColumn.value?.id;
    if (!columnId) return;
    return {
      columnId,
      keys: runtime.lanes.value.filter(lane => lane.count && !isLaneCollapsed(lane.keyId)).map(lane => lane.key),
    };
  },
  toggleLaneCollapsed,
  getCollapsedLaneKeys: () => Array.from(collapsedLaneKeys.value),
  startSyntheticDrag(laneKeyId, cardIndex, targetLaneKeyId) {
    const row = runtime.getLaneCard(laneKeyId, cardIndex);
    const host = scrollHostRef.value;
    if (!row || !host) return false;
    const cardEl = host.querySelector<HTMLElement>(
      `[data-board-lane-key="${laneKeyId}"] [data-board-card-index="${cardIndex}"]`
    );
    const targetLaneEl = host.querySelector<HTMLElement>(
      `[data-board-lane-key="${targetLaneKeyId}"]`
    );
    if (!cardEl || !targetLaneEl) return false;
    const cardRect = cardEl.getBoundingClientRect();
    const targetRect = targetLaneEl.getBoundingClientRect();
    dragController.startSyntheticDrag({
      row,
      sourceLaneKeyId: laneKeyId,
      sourceIndex: cardIndex,
      targetLaneKeyId,
      rect: { left: cardRect.left, top: cardRect.top, width: cardRect.width },
      targetX: Math.round(targetRect.left + targetRect.width * 0.35),
      targetY: Math.round(targetRect.top + 86),
    });
    return true;
  },
  cancelSyntheticDrag: () => dragController.cancelDrag(),
  getFindState: () => boardFind.state.value,
  openFind: boardFind.openFind,
  closeFind: boardFind.closeFind,
  setFindQuery: boardFind.setQuery,
  nextFindMatch: boardFind.nextMatch,
  prevFindMatch: boardFind.prevMatch,
  getUndoState: () => undoHistory.toolbarState.value,
  undo: () => undoHistory.undo(),
  redo: () => undoHistory.redo(),
  runRecordAction,
};

defineExpose(exposedHandle);

watch(
  () => runtime.lanes.value.length,
  () => {
    void nextTick(updateScrollFades);
  }
);

onMounted(() => {
  updateScrollFades();
  if (scrollHostRef.value && typeof ResizeObserver !== 'undefined') {
    scrollHostObserver = new ResizeObserver(updateScrollFades);
    scrollHostObserver.observe(scrollHostRef.value);
  }
});

onBeforeUnmount(() => {
  scrollHostObserver?.disconnect();
  scrollHostObserver = null;
});
</script>

<template>
  <section
    class="base-board"
    role="region"
    :aria-label="tBoard('base.board.aria')"
    data-base-board="true"
    @keydown="onBoardRootKeydown"
  >
    <BaseBoardConfigBar
      v-if="showConfigBar && runtime.activeGroupColumn.value"
      :groupable-columns="runtime.groupableColumns.value"
      :active-group-column="runtime.activeGroupColumn.value"
      :all-columns="columns"
      :card-columns="runtime.cardColumns.value"
      :translate="translate"
      @update:group-column-id="emit('update:groupColumnId', $event)"
      @update:card-column-ids="emit('update:cardColumnIds', $event)"
    />

    <div
      v-if="activeNotice"
      ref="noticeLayer"
      class="base-board__floating-notice-layer"
      data-board-notice="true"
    >
      <NotificationBar
        :visible="true"
        :message="activeNotice.text"
        :type="activeNotice.isError ? 'error' : 'info'"
        position="container"
        :right="16"
      >
        <template #actions>
          <IconButton
            size="xs"
            variant="ghost"
            :label="tBoard('base.board.clearNoticeAria')"
            data-board-notice-dismiss="true"
            @click="clearActiveNotice"
          >
            <CloseIcon />
          </IconButton>
        </template>
      </NotificationBar>
    </div>

    <div v-if="!runtime.hasGroupsPort.value" class="base-board__empty">
      {{ tBoard('base.board.noGroupsPort') }}
    </div>
    <div v-else-if="!runtime.activeGroupColumn.value" class="base-board__empty">
      {{ tBoard('base.board.noGroupableColumn') }}
    </div>
    <div v-else-if="isFilteredEmptyBoard" class="base-board__empty" data-board-empty="filtered">
      <p class="base-board__empty-title">
        {{ formatGridMessage(translate, 'base.grid.emptyGuide.filteredTitle') }}
      </p>
      <p class="base-board__empty-desc">
        {{ formatGridMessage(translate, 'base.grid.emptyGuide.filteredDescription') }}
      </p>
      <BaseButton
        size="sm"
        variant="outline"
        data-empty-clear-filter="true"
        @click="emit('clearFilter')"
      >
        {{ formatGridMessage(translate, 'base.grid.emptyGuide.clearFilter') }}
      </BaseButton>
    </div>
    <div
      v-else
      ref="scrollHostRef"
      :class="[
        'base-board__scroll-host',
        {
          'base-board__scroll-host--fade-left': canScrollLeft,
          'base-board__scroll-host--fade-right': canScrollRight,
        },
      ]"
      @scroll="updateScrollFades"
    >
      <div
        :class="[
          BOARD_CLASSES.root,
          'base-board__grid',
          {
            [BOARD_CLASSES.dragging]: dragController.drag.value?.active,
          },
        ]"
        :style="boardGridStyle"
      >
        <BaseBoardLane
          v-for="(lane, idx) in runtime.lanes.value"
          :key="lane.keyId"
          :ref="el => setLaneRef(lane.keyId, el)"
          :lane="lane"
          :lane-index="idx"
          :group-column="runtime.activeGroupColumn.value"
          :table="table"
          :title-column="runtime.titleColumn.value"
          :card-columns="runtime.cardColumns.value"
          :editor-registry="editorRegistry"
          :revision="runtime.revision.value"
          :drag="dragController.drag.value"
          :open-menu-row-id="cardMenu?.row.rowId ?? null"
          :active-find-card-index="
            boardFind.activeMatch.value?.groupKeyId === lane.keyId
              ? boardFind.activeMatch.value.rowIndexInGroup
              : null
          "
          :collapsed="isLaneCollapsed(lane.keyId)"
          :can-add-card="runtime.canAddCard.value"
          :adding-card="runtime.addingLaneKeyId.value === lane.keyId"
          :get-card="runtime.getLaneCard"
          :translate="translate"
          @sync-viewport="runtime.syncLaneViewport"
          @card-pointer-down="dragController.startDrag"
          @card-click-capture="dragController.swallowClickAfterDrag"
          @open-detail="emit('openRowDetail', $event)"
          @open-card-menu="openCardMenu"
          @open-card-context-menu="openCardContextMenu"
          @navigate-card="navigateCard"
          @create-card="(targetLane, title) => void handleCreateCardInLane(targetLane, title)"
          @toggle-collapse="toggleLaneCollapsed"
        />
      </div>
    </div>

    <Teleport to="body">
      <article
        v-if="dragController.drag.value?.active"
        :class="[BOARD_CLASSES.card, BOARD_CLASSES.cardFloating]"
        :style="{
          left: `${dragController.drag.value.x - dragController.drag.value.offsetX}px`,
          top: `${dragController.drag.value.y - dragController.drag.value.offsetY}px`,
          width: `${dragController.drag.value.width}px`,
        }"
        data-board-floating-card="true"
        aria-hidden="true"
      >
        <span :class="BOARD_CLASSES.title">
          {{ formatFloatingTitle(dragController.drag.value.row) }}
        </span>
        <p v-if="formatFloatingMeta(dragController.drag.value.row)" :class="BOARD_CLASSES.meta">
          {{ formatFloatingMeta(dragController.drag.value.row) }}
        </p>
      </article>
    </Teleport>

    <Teleport to="body">
      <DropdownTransition leave-only>
        <div
          v-if="cardMenu !== null"
          ref="cardMenuRef"
          class="base-grid__action-menu-layer"
          :style="cardMenuStyle"
          data-board-card-menu-panel="true"
          @contextmenu.prevent
          @keydown.esc.capture.stop.prevent="closeCardMenuAndRestoreFocus"
        >
          <CustomSelect
            class="base-grid__action-menu"
            :model-value="null"
            :options="cardMenuOptions"
            :manual-mode="true"
            :parent-is-open="cardMenu !== null"
            :restore-focus-on-close="false"
            semantic-role="menu"
            variant="minimal"
            :bordered="false"
            :external-trigger-ref="retainedCardMenuAnchor"
            :enable-keyboard-nav="true"
            :trigger-aria-label="tBoard('base.board.cardActionsAria')"
            options-max-height="360px"
            :class-names="CARD_MENU_CLASS_NAMES"
            @update:model-value="handleCardMenuSelect"
            @close="closeCardMenu"
          />
        </div>
      </DropdownTransition>
    </Teleport>

    <BaseTaskActionDialogs
      :pending-reclaim="tasks.pendingReclaim.value"
      :pending-review="tasks.pendingReview.value"
      :busy="Boolean(tasks.busyRowId.value)"
      :translate="translate"
      @confirm-reclaim="choice => void tasks.confirmReclaim(choice)"
      @update:review-draft="tasks.updateReviewDraft"
      @submit-review="() => void tasks.submitPendingReview()"
      @cancel="tasks.cancelPendingDialog"
    />
  </section>
</template>

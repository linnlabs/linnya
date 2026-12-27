<script setup lang="ts">
import type { JsonValue } from '@app/schemas';
import {
  BaseButton,
  DETAIL_PANE_CLASSES,
  IconButton,
  InlineTextInput,
  SkeletonRows,
  isModalOverlayOpen,
  useEscapeLayer,
  useHoverTooltipService,
} from '@linnya/renderer-ui';
import {
  AddIcon,
  ChevronIcon,
  CloseIcon,
  FullscreenIcon,
  MoreIcon,
  SidebarIcon,
} from '@linnya/renderer-ui/icons';
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue';
import {
  BaseGridConflictPanel,
  BaseGridEditorPopover,
  BaseGridOpenConflictButton,
  BaseGridRowMenu,
  BaseTaskActionDialogs,
  DEFAULT_GRID_CELL_EDITOR_REGISTRY,
  executeCreateLinkedRow,
  findOptionByName,
  formatGridMessage,
  formatGridWriteFailure,
  appendedColumnOptionInputs,
  isOptionEditableColumnType,
  recordTableUndoStep,
  resolveCellEditorRegistration,
  resolveGridText,
  resolveRowActionAvailability,
  useGridTasks,
  waitForSyncedOptionId,
  type BaseGridColumn,
  type BaseGridTableSource,
  type BaseQueryRowReader,
  type BaseGridTaskActionRequest,
  type BaseGridTaskNoteEntry,
  type CreateLinkedRowRequestPayload,
  type GridCellEditorRegistry,
  type GridEditCommitReason,
  type GridRecordActionId,
  type GridRowMenuActionId,
  type GridRowMenuAnchor,
  type GridTranslateFn,
} from '../../grid';
import {
  defaultRecordDetailTranslate,
  formatRecordDetailMessage,
  type RecordDetailMessageKey,
} from '../definitions/recordDetailMessages';
import type {
  BaseRecordDetailBacklinkItem,
  BaseRecordDetailBacklinkSource,
  BaseRecordDetailPreload,
} from '../definitions/recordDetailTypes';
import { resolveRelationDocumentTitles } from '../functions/changedOutputTitles';
import {
  resolveDetailPositionMessage,
  shouldDetailCloseOnEscape,
  shouldShowBacklinksSection,
} from '../functions/recordDetailFields';
import type { RecordHistoryChangeView } from '../functions/recordHistoryView';
import { hostNavigation, openFromDetail } from '../orchestration/openFromDetail';
import { useRecordDetail } from '../orchestration/useRecordDetail';
import { useRecordCompanion } from '../orchestration/useRecordCompanion';
import { useRecordHistory } from '../orchestration/useRecordHistory';
import { useRecordDetailWidth } from '../orchestration/useRecordDetailWidth';
import BaseRecordDetailFieldRow from './BaseRecordDetailFieldRow.vue';
import BaseRecordDetailBacklinks from './BaseRecordDetailBacklinks.vue';
import BaseRecordDetailHistory from './BaseRecordDetailHistory.vue';
import BaseRecordDetailTaskSection from './BaseRecordDetailTaskSection.vue';

const props = withDefaults(
  defineProps<{
    /** 按当前视图读的表：位置和上下条。 */
    table: BaseGridTableSource;
    /** 按给定查询读：被当前筛选排除的本条、同表的被引用记录按全表读。 */
    tableRows: BaseQueryRowReader;
    rowId: string | null;
    columns: readonly BaseGridColumn[];
    hiddenColumns?: readonly BaseGridColumn[];
    titleColumnId: string | null;
    editorRegistry?: GridCellEditorRegistry;
    expanded?: boolean;
    restoreFocus?: () => void;
    openExternalDocument?: (source: BaseRecordDetailBacklinkSource) => Promise<void> | void;
    /** 当前视图名，位置行据此说明“在哪个列表里第几条”。 */
    viewName?: string;
    /** 隐藏字段的来由：表格视图里是被隐藏的列，看板与画廊里是没放到卡片上的字段。 */
    hiddenFieldsContext?: 'view' | 'cards';
    /**
     * 执行网格行菜单里的同一组记录动作（复制、在下方新建、移入回收站）；返回新出现的记录 ID。
     * 由持有网格的一方提供，不提供时头部不显示“更多”。
     */
    runRecordAction?: (
      record: { readonly rowId: string; readonly version: number },
      action: GridRecordActionId
    ) => Promise<string | null>;
    /** 调用方打开面板前预读的结果或超时移交的在途读取，供首帧直接呈现或接续等待。 */
    preloaded?: BaseRecordDetailPreload | null;
    translate?: GridTranslateFn;
  }>(),
  {
    hiddenColumns: () => [],
    editorRegistry: () => DEFAULT_GRID_CELL_EDITOR_REGISTRY,
    expanded: undefined,
    restoreFocus: undefined,
    openExternalDocument: undefined,
    viewName: undefined,
    hiddenFieldsContext: 'view',
    runRecordAction: undefined,
    preloaded: null,
    translate: defaultRecordDetailTranslate,
  }
);

const emit = defineEmits<{
  close: [];
  selectRow: [rowId: string];
  rowOpened: [rowId: string];
  cellOpened: [rowId: string, columnId: string];
  'update:expanded': [expanded: boolean];
  openExternalRecord: [source: BaseRecordDetailBacklinkSource];
  taskAction: [request: BaseGridTaskActionRequest];
  /** 只有标题列的表在字段区空态里点“新建列”；锚点用来挂新建列弹层。 */
  addColumn: [anchorEl: HTMLElement];
}>();

const localExpanded = shallowRef(false);
const isExpanded = computed(() => props.expanded ?? localExpanded.value);

function setExpanded(next: boolean): void {
  if (props.expanded === undefined) {
    localExpanded.value = next;
  }
  emit('update:expanded', next);
}

function toggleExpanded(): void {
  setExpanded(!isExpanded.value);
}

function tDetail(
  key: RecordDetailMessageKey,
  params?: Readonly<Record<string, string | number>>
): string {
  return formatRecordDetailMessage(props.translate, key, params);
}

useHoverTooltipService();

const panelRef = ref<HTMLElement | null>(null);
const detailWidth = useRecordDetailWidth(panelRef, () => isExpanded.value);
const popoverAnchorEl = ref<HTMLElement | null>(null);
let savedFocusTarget: HTMLElement | null = null;

const detail = useRecordDetail({
  table: computed(() => props.table),
  tableRows: computed(() => props.tableRows),
  rowId: computed(() => props.rowId),
  columns: computed(() => props.columns),
  hiddenColumns: computed(() => props.hiddenColumns ?? props.table.hiddenColumns ?? []),
  titleColumnId: computed(() => props.titleColumnId),
  editorRegistry: computed(() => props.editorRegistry),
  translate: computed(() => props.translate),
  preloaded: computed(() => props.preloaded ?? null),
  onSelectRow: nextRowId => emit('selectRow', nextRowId),
  onEditResumed: columnId => void anchorResumedEditor(columnId),
});

const recordVersion = computed(() => detail.record.value?.version ?? null);
const history = useRecordHistory({
  table: computed(() => props.table),
  snapshot: detail.snapshot,
  version: recordVersion,
  columns: computed(() => detail.allFieldEntries.value.map(entry => entry.column)),
  canEdit: column =>
    !column.readonly && resolveCellEditorRegistration(props.editorRegistry, column.type).editable,
  translate: computed(() => props.translate),
});

watch(
  () => detail.record.value?.rowId,
  id => { if (id && id === props.rowId) emit('rowOpened', id); },
  { immediate: true }
);

function onReviewFieldOpened(columnId: string) {
  const id = detail.record.value?.rowId;
  if (id) emit('cellOpened', id, columnId);
}

const tasks = useGridTasks({
  table: computed(() => props.table),
  translate: computed(() => props.translate),
  onEmitAction: req => emit('taskAction', req),
});

const taskRowState = computed(() => tasks.getRowState(detail.record.value ?? undefined));

// 端口既可在 getRowState 内联交付 notes，也可通过 readNotes 按行读取历史意见与交付说明；读取失败时退回内联的那份。
const portNotes = useRecordCompanion({
  snapshot: detail.snapshot,
  version: recordVersion,
  fromSnapshot: snapshot => snapshot.companions.taskNotes,
  reader: () => props.table.tasks?.readNotes,
});

const taskNotes = computed<readonly BaseGridTaskNoteEntry[]>(
  () => (portNotes.outcome.value?.ok ? portNotes.outcome.value.value : taskRowState.value?.notes) ?? []
);

function handleDetailApprove(): void {
  const rec = detail.record.value;
  if (!rec) return;
  void tasks.executeTaskAction(rec, 'approve');
}

function handleDetailRequestReclaim(): void {
  const rec = detail.record.value;
  if (!rec) return;
  tasks.requestHumanAction(rec, 'reclaim');
}

function handleDetailRequestCancel(): void {
  const rec = detail.record.value;
  if (!rec) return;
  tasks.requestHumanAction(rec, 'cancel');
}

async function handleDetailSubmitApprove(note: string): Promise<boolean> {
  const rec = detail.record.value;
  if (!rec) return false;
  const ok = await tasks.executeTaskAction(rec, 'approve', note);
  if (ok && note) void portNotes.refresh();
  return ok;
}

async function handleDetailSubmitReturn(note: string): Promise<boolean> {
  const rec = detail.record.value;
  if (!rec) return false;
  const ok = await tasks.executeTaskAction(rec, 'return', note);
  if (ok) {
    void portNotes.refresh();
  }
  return ok;
}

const outputDocumentTitles = computed(() =>
  resolveRelationDocumentTitles(detail.record.value?.presentation)
);

const titleRegistration = computed(() =>
  detail.titleEntry.value
    ? resolveCellEditorRegistration(props.editorRegistry, detail.titleEntry.value.column.type)
    : null
);

const titleText = computed(() => {
  const rec = detail.record.value;
  const entry = detail.titleEntry.value;
  const reg = titleRegistration.value;
  if (!rec || !entry || !reg) return '';
  const text = reg
    .formatDisplay(rec.cells[entry.column.id], {
      column: entry.column,
      presentationText: rec.presentation?.[entry.column.id]?.text,
      translate: props.translate,
    })
    .trim();
  return text || tDetail('base.detail.untitled');
});

const titleEditable = computed(() =>
  Boolean(
    detail.record.value &&
      titleRegistration.value?.editable &&
      !detail.titleEntry.value?.column.readonly
  )
);

const headingText = computed(() => {
  if (titleText.value) return titleText.value;
  return detail.loading.value ? tDetail('base.detail.loading') : tDetail('base.detail.aria');
});

const isEditingTitle = computed(() => {
  const session = detail.editController.session.value;
  const entry = detail.titleEntry.value;
  return Boolean(
    session &&
      entry &&
      session.interactionMode === 'inline-text' &&
      session.columnId === entry.column.id
  );
});

// 标题本身就是触发器，可访问名称同时说出这是哪一列、现在写的是什么。
const titleEditAria = computed(() =>
  tDetail('base.detail.editTitleAria', {
    field: detail.titleEntry.value?.column.label ?? '',
    title: titleText.value,
  })
);

const titleEditError = computed(() => {
  const raw = detail.editController.session.value?.errorMessage;
  return raw ? resolveGridText(props.translate, raw) : null;
});

const transientEditError = computed(() => {
  const raw = detail.editController.transientError.value;
  return raw ? resolveGridText(props.translate, raw) : null;
});

const positionText = computed(() => {
  const { index, total } = detail.nav.value;
  const message = resolveDetailPositionMessage({
    viewName: props.viewName,
    index,
    total,
    resolved: detail.navResolved.value,
  });
  return message ? tDetail(message.key, message.params) : '';
});

function captureOriginFocus(): void {
  const active = document.activeElement;
  if (!(active instanceof HTMLElement)) {
    savedFocusTarget = null;
    return;
  }
  const cell = active.closest<HTMLElement>('[role="gridcell"]');
  savedFocusTarget = cell ?? active;
}

function restoreOriginFocus(): void {
  const target = savedFocusTarget;
  savedFocusTarget = null;
  if (props.restoreFocus) {
    props.restoreFocus();
    return;
  }
  if (target && target.isConnected) {
    target.focus({ preventScroll: true });
  }
}

function requestClose(): void {
  detail.editController.cancelEdit();
  popoverAnchorEl.value = null;
  if (isExpanded.value) {
    setExpanded(false);
  }
  emit('close');
  void nextTick(() => {
    restoreOriginFocus();
  });
}

function activateField(
  column: BaseGridColumn,
  anchorEl: HTMLElement,
  press?: { readonly target: Element; readonly clickCount: number }
): void {
  const rec = detail.record.value;
  if (!rec) return;
  const reg = resolveCellEditorRegistration(props.editorRegistry, column.type);
  if (!reg.editable || column.readonly) return;

  // 点中评分的星直接写分，和网格一致，不打开编辑框。
  const clicked = press
    ? detail.editController.clickCellValue({ rowIndex: 0, column, ...press })
    : null;
  if (clicked) {
    void clicked;
    return;
  }

  if (reg.interactionMode === 'checkbox-toggle') {
    void detail.editController.toggleCheckboxCell({ rowIndex: 0, column });
    return;
  }

  popoverAnchorEl.value = reg.interactionMode === 'popover' ? anchorEl : null;
  detail.editController.startEdit({ rowIndex: 0, column });
}

function activateTitleEdit(): void {
  const entry = detail.titleEntry.value;
  if (!entry || !titleEditable.value || isEditingTitle.value) return;
  popoverAnchorEl.value = null;
  detail.editController.startEdit({ rowIndex: 0, column: entry.column });
}

function fieldTrigger(columnId: string): HTMLElement | null {
  const triggers = panelRef.value?.querySelectorAll<HTMLElement>('[data-detail-value-trigger]');
  return Array.from(triggers ?? []).find(el => el.dataset.detailValueTrigger === columnId) ?? null;
}

/**
 * 编辑器卸载后焦点会掉到 body，键盘用户就找不到刚才那一项了；用键盘结束编辑（Enter、Esc、选中选项）时
 * 把焦点还给该字段（标题就还给标题）。点外部提交时焦点已经去了用户点的地方，不抢回来。
 */
function focusDetailField(columnId: string): void {
  void nextTick(() => {
    const target =
      detail.titleEntry.value?.column.id === columnId
        ? panelRef.value?.querySelector<HTMLElement>('[data-detail-title-trigger="true"]')
        : fieldTrigger(columnId);
    target?.focus({ preventScroll: true });
  });
}

/** 换过记录后原来的字段元素已不在，浮层要挂到重新画出来的那一个上。 */
async function anchorResumedEditor(columnId: string): Promise<void> {
  await nextTick();
  if (detail.editController.session.value?.interactionMode !== 'popover') return;
  popoverAnchorEl.value = fieldTrigger(columnId);
}

function handleOpenConflictRecord(): void {
  void openFromDetail(props.translate, 'base.detail.openRecordFailed', async () => {
    if (!(await detail.openConflictRecord())) return false;
    // 编辑器随原记录收起，焦点留在面板里，方向键、K / J 和 Esc 才接得上。
    await nextTick();
    panelRef.value?.focus({ preventScroll: true });
    return true;
  });
}

function finishEdit(done: boolean, columnId: string | undefined, reason: GridEditCommitReason): void {
  if (!done) return;
  popoverAnchorEl.value = null;
  if (columnId && reason !== 'blur') focusDetailField(columnId);
}

function handleCommit(reason: GridEditCommitReason): void {
  const columnId = detail.editController.session.value?.columnId;
  void detail.editController.commitEdit().then(done => finishEdit(done, columnId, reason));
}

function handleTitleCommit(value: string): void {
  const session = detail.editController.session.value;
  if (!session) return;
  if (session.draft !== value) detail.editController.setDraft(value);
  const editorEl = panelRef.value?.querySelector<HTMLElement>('[data-detail-title-editor="true"]');
  const reason: GridEditCommitReason =
    editorEl && document.activeElement === editorEl ? 'enter' : 'blur';
  handleCommit(reason);
}

function handleCommitValue(value: JsonValue, reason: GridEditCommitReason): void {
  const columnId = detail.editController.session.value?.columnId;
  void detail.editController.commitValue(value).then(done => finishEdit(done, columnId, reason));
}

function handleCancelEdit(): void {
  const columnId = detail.editController.session.value?.columnId;
  detail.editController.cancelEdit();
  popoverAnchorEl.value = null;
  if (columnId) focusDetailField(columnId);
}

function handleBlurOutside(): void {
  handleCommit('blur');
}

function isInsidePopoverAnchor(target: Node): boolean {
  return Boolean(popoverAnchorEl.value?.contains(target));
}

const allDetailColumns = computed(() => [
  ...props.columns,
  ...(props.hiddenColumns ?? props.table.hiddenColumns ?? []),
]);

watch(allDetailColumns, cols => {
  const active = detail.editController.session.value;
  if (!active) return;
  const live = cols.find(col => col.id === active.columnId);
  if (live) detail.editController.syncSessionColumn(live);
});

const creatingInlineOption = shallowRef(false);
const creatingLinkedRow = shallowRef(false);

async function handleCreateLinkedRow(payload: CreateLinkedRowRequestPayload): Promise<void> {
  const session = detail.editController.session.value;
  if (!session || session.columnType !== 'relation' || creatingLinkedRow.value) return;
  creatingLinkedRow.value = true;
  try {
    const outcome = await executeCreateLinkedRow({
      table: props.table,
      session,
      targetTableId: payload.targetTableId,
      title: payload.title,
      translate: props.translate,
      applyConfirmedWrite: detail.applyConfirmedWrite,
      recordUndoStep: step => recordTableUndoStep(props.table.containerId, step),
      refreshAfterWrite: () => {
        void detail.reload();
      },
    });
    if (!outcome.ok) {
      detail.editController.setSessionError(outcome.message);
      return;
    }
    detail.editController.cancelEdit();
    popoverAnchorEl.value = null;
  } catch (error) {
    const reason = error instanceof Error && error.message.trim() ? error.message.trim() : '';
    detail.editController.setSessionError(
      reason
        ? formatGridMessage(props.translate, 'base.grid.edit.submitFailed', {
            reason: resolveGridText(props.translate, reason),
          })
        : formatGridMessage(props.translate, 'base.grid.edit.submitUnknownError')
    );
  } finally {
    creatingLinkedRow.value = false;
  }
}

async function handleCreateInlineOption(rawName: string): Promise<void> {
  const session = detail.editController.session.value;
  const ops = props.table.source.columnOperations;
  if (!session || !ops || creatingInlineOption.value) return;
  const liveCol = allDetailColumns.value.find(col => col.id === session.columnId) ?? session.column;
  if (!liveCol || !isOptionEditableColumnType(liveCol.type)) return;
  const trimmed = rawName.trim();
  if (!trimmed) return;

  const existing = findOptionByName(liveCol.options, trimmed);
  if (existing?.id) {
    if (session.columnType === 'multi_select') {
      const cur = Array.isArray(session.draftValue)
        ? session.draftValue.filter((id): id is string => typeof id === 'string')
        : [];
      if (!cur.includes(existing.id)) detail.editController.setDraftValue([...cur, existing.id]);
      detail.editController.setFilterQuery('');
    } else {
      handleCommitValue(existing.id, 'enter');
    }
    return;
  }

  creatingInlineOption.value = true;
  try {
    const receipt = await ops.apply({
      kind: 'options',
      containerId: props.table.containerId,
      columnId: liveCol.id,
      ...(liveCol.tagId ? { tagId: liveCol.tagId } : {}),
      options: appendedColumnOptionInputs(liveCol, trimmed),
      expectedLayoutRevision: props.table.source.layoutTarget?.expectedLayoutRevision ?? 0,
    });
    if (!receipt.ok) {
      detail.editController.setSessionError(
        formatGridMessage(props.translate, 'base.grid.choice.createOptionFailed', {
          reason: formatGridWriteFailure(props.translate, receipt),
        })
      );
      return;
    }

    const createdId = await waitForSyncedOptionId({
      getOptions: () => allDetailColumns.value.find(col => col.id === liveCol.id)?.options,
      watchSource: allDetailColumns,
      optionName: trimmed,
    });
    if (!createdId) {
      detail.editController.setSessionError(
        formatGridMessage(props.translate, 'base.grid.choice.createOptionSyncFailed')
      );
      return;
    }
    const latestSession = detail.editController.session.value;
    if (!latestSession || latestSession.columnId !== liveCol.id) return;
    if (latestSession.columnType === 'multi_select') {
      const cur = Array.isArray(latestSession.draftValue)
        ? latestSession.draftValue.filter((id): id is string => typeof id === 'string')
        : [];
      if (!cur.includes(createdId)) detail.editController.setDraftValue([...cur, createdId]);
      detail.editController.setFilterQuery('');
    } else {
      handleCommitValue(createdId, 'enter');
    }
  } finally {
    creatingInlineOption.value = false;
  }
}

/**
 * 恢复旧值与手动改这一格走同一条写入路径：带当前版本写入、记一步撤销，冲突时在字段上提示。
 * 写入成功后行版本变化，改动记录随之重读，恢复本身记成最新一条。
 */
async function handleHistoryRestore(change: RecordHistoryChangeView): Promise<void> {
  const restore = change.restore;
  if (!restore) return;
  const { column, value } = restore;
  const reg = resolveCellEditorRegistration(props.editorRegistry, column.type);
  if (reg.interactionMode === 'checkbox-toggle') {
    // 勾选列只能切换；当前值已经等于旧值时不写。
    if (Boolean(detail.record.value?.cells[column.id]) !== Boolean(value))
      await detail.editController.toggleCheckboxCell({ rowIndex: 0, column });
    return;
  }
  popoverAnchorEl.value = null;
  if (!detail.editController.startEdit({ rowIndex: 0, column })) return;
  await detail.editController.commitValue(value);
}

async function handleHistoryConversation(conversationId: string): Promise<void> {
  const projectId = history.projectId.value;
  if (!projectId) return;
  await openFromDetail(props.translate, 'base.detail.openConversationFailed', () =>
    hostNavigation()?.openConversation({ conversationId, scope: { kind: 'project', projectId } })
  );
}

/** 领取或交付这条任务的对话；数据源没有提供时任务分区只显示对话名。 */
const openTaskConversation = computed(() => {
  const open = props.table.tasks?.openConversation;
  if (!open) return undefined;
  return (conversationId: string) =>
    openFromDetail(props.translate, 'base.detail.openConversationFailed', () => open(conversationId));
});

async function handleBacklinkClick(item: BaseRecordDetailBacklinkItem): Promise<void> {
  if (item.inSameTable) {
    emit('selectRow', item.rowId);
    return;
  }
  const source = item.source;
  if (!source) return;
  emit('openExternalRecord', source);
  if (props.openExternalDocument) {
    await props.openExternalDocument(source);
    return;
  }
  await openFromDetail(props.translate, 'base.detail.openSourceFailed', () =>
    hostNavigation()?.openDocumentTarget({
      type: 'base',
      projectId: source.projectId,
      documentId: source.containerId,
      displayName: source.tableName,
      parameters: { recordId: source.rowId },
    })
  );
}

function handleRegenerateField(columnId: string): void {
  const gen = props.table.source.generation;
  const rec = detail.record.value;
  if (!gen || !rec) return;
  void gen.submit({
    containerId: props.table.containerId,
    columnId,
    ...(props.table.source.layoutTarget?.viewId
      ? { viewId: props.table.source.layoutTarget.viewId }
      : {}),
    scope: { kind: 'regenerateCell', rowId: rec.rowId },
  });
}

const visibleFieldEntries = computed(() =>
  detail.fieldEntries.value.filter(entry => !entry.hidden)
);
const hiddenFieldEntries = computed(() =>
  detail.fieldEntries.value.filter(entry => entry.hidden)
);
const hiddenFieldsExpanded = shallowRef(false);
const hiddenFieldsToggleText = computed(() =>
  tDetail(
    props.hiddenFieldsContext === 'cards'
      ? 'base.detail.offCardFieldsToggle'
      : 'base.detail.hiddenFieldsToggle',
    { count: hiddenFieldEntries.value.length }
  )
);

// 只有标题列的表：字段区没有任何可填的项，给一句说明和“新建列”，而不是留一片空白。
const hasNoFields = computed(() => detail.fieldEntries.value.length === 0);
const canAddColumn = computed(() => Boolean(props.table.source.columnOperations));

function requestAddColumn(event: MouseEvent): void {
  const anchor = event.currentTarget instanceof HTMLElement ? event.currentTarget : null;
  if (anchor) emit('addColumn', anchor);
}

const showBacklinks = computed(() =>
  shouldShowBacklinksSection({
    available: detail.backlinksAvailable.value,
    count: detail.backlinks.value.length,
    hasError: Boolean(detail.backlinksError.value),
  })
);

// “更多”菜单与网格行菜单是同一个组件、同一组动作，执行交给持有网格的一方，不在详情里另写一份。
const rowActionAvailability = computed(() =>
  resolveRowActionAvailability(props.table.source.operations)
);
const showMoreMenu = computed(() => {
  const availability = rowActionAvailability.value;
  return Boolean(
    props.runRecordAction &&
      (availability.canDuplicate || availability.canInsertBelow || availability.canDelete)
  );
});
const moreMenu = shallowRef<GridRowMenuAnchor | null>(null);

function toggleMoreMenu(event: MouseEvent): void {
  const rec = detail.record.value;
  const anchorEl = event.currentTarget instanceof HTMLElement ? event.currentTarget : null;
  if (!rec || moreMenu.value) {
    moreMenu.value = null;
    return;
  }
  moreMenu.value = { rowId: rec.rowId, anchorEl, point: null, deleteRowCount: 1 };
}

async function handleMoreAction(action: GridRowMenuActionId): Promise<void> {
  moreMenu.value = null;
  const rec = detail.record.value;
  const run = props.runRecordAction;
  if (!rec || !run || action === 'openDetail') return;
  const createdRowId = await run({ rowId: rec.rowId, version: rec.version }, action);
  // 复制或新建出来的那条直接在详情里打开，用户马上能填写。
  if (createdRowId) emit('selectRow', createdRowId);
}

watch(
  () => props.table.containerId,
  () => {
    hiddenFieldsExpanded.value = false;
  }
);

watch(
  () => props.rowId,
  (nextId, prevId) => {
    moreMenu.value = null;
    if (nextId && !prevId) {
      captureOriginFocus();
      void nextTick(() => {
        panelRef.value?.focus({ preventScroll: true });
      });
    }
    if (!nextId) {
      popoverAnchorEl.value = null;
      localExpanded.value = false;
      hiddenFieldsExpanded.value = false;
    }
  },
  { immediate: true }
);

function isEditableKeyboardTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  return Boolean(
    target.closest(
      'input, textarea, select, [contenteditable="true"], [contenteditable=""], [role="textbox"]'
    )
  );
}

function onWindowKeydown(event: KeyboardEvent): void {
  if (!props.rowId || event.defaultPrevented) return;
  if (event.isComposing || event.key === 'Process' || event.keyCode === 229) return;
  // 正在编辑字段或上层存在模态浮层时，把按键留给当前编辑器/浮层。
  if (detail.editController.session.value || isModalOverlayOpen()) return;

  if ((event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && event.key === 'Enter') {
    if (isEditableKeyboardTarget(event.target)) return;
    event.preventDefault();
    toggleExpanded();
    return;
  }

  if (isEditableKeyboardTarget(event.target)) return;

  // ⌥↑ / ⌥↓（Alt+↑ / Alt+↓）全局切换上一条/下一条，不与表格方向键、系统键或单元格输入冲突。
  if (event.altKey && !event.metaKey && !event.ctrlKey && !event.shiftKey) {
    if (event.key === 'ArrowUp') {
      if (!detail.nav.value.canPrev) return;
      event.preventDefault();
      void detail.goPrev();
      return;
    }
    if (event.key === 'ArrowDown') {
      if (!detail.nav.value.canNext) return;
      event.preventDefault();
      void detail.goNext();
      return;
    }
  }

  // 焦点位于详情面板内时，K / J 切换上一条 / 下一条，避免在网格单元格直接键入字母时误触发。
  if (
    !event.metaKey &&
    !event.ctrlKey &&
    !event.altKey &&
    !event.shiftKey &&
    panelRef.value &&
    event.target instanceof Node &&
    panelRef.value.contains(event.target)
  ) {
    const lower = event.key.toLowerCase();
    if (lower === 'k') {
      if (!detail.nav.value.canPrev) return;
      event.preventDefault();
      void detail.goPrev();
      return;
    }
    if (lower === 'j') {
      if (!detail.nav.value.canNext) return;
      event.preventDefault();
      void detail.goNext();
    }
  }
}

onMounted(() => {
  window.addEventListener('keydown', onWindowKeydown);
});

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onWindowKeydown);
});

/**
 * 面板打开期间一直在浮层栈里，位置固定在打开时那一层：之后打开的字段浮层、菜单都在它上面，
 * Esc 先关它们，不会连带关掉面板。（以前编辑时出栈、结束后重新入栈，会跑到刚关掉的浮层上面，
 * 同一次 Esc 冒泡到栈时就把面板也关了。）
 */
useEscapeLayer({
  active: computed(() => Boolean(props.rowId)),
  onEscape: event => {
    if (detail.editController.session.value) {
      handleCancelEdit();
      return;
    }
    if (
      !shouldDetailCloseOnEscape({
        panel: panelRef.value,
        target: event.target,
        expanded: isExpanded.value,
      })
    ) {
      return;
    }
    event.preventDefault();
    requestClose();
  },
});
</script>

<template>
  <aside
    v-if="rowId"
    ref="panelRef"
    :class="[
      DETAIL_PANE_CLASSES.root,
      'base-record-detail',
      {
        'base-record-detail--expanded': isExpanded,
        'base-record-detail--floating': detailWidth.floating.value,
        'base-record-detail--resizing': detailWidth.resizing.value,
      },
    ]"
    :style="isExpanded ? undefined : { '--base-record-detail-width': `${detailWidth.width.value}px` }"
    :role="isExpanded ? 'region' : 'complementary'"
    tabindex="-1"
    :aria-label="tDetail('base.detail.aria')"
    data-record-detail-panel="true"
    :data-record-detail-expanded="isExpanded ? 'true' : 'false'"
    :data-record-detail-row-id="rowId"
    :data-record-detail-floating="detailWidth.floating.value ? 'true' : undefined"
  >
    <!-- 左缘调宽把手：往左拖变宽，双击回到初始宽；放大查看时铺满表格区，不需要。 -->
    <div
      v-if="!isExpanded"
      class="base-record-detail__resize-handle"
      role="separator"
      aria-orientation="vertical"
      tabindex="0"
      :aria-label="tDetail('base.detail.resizeAria')"
      :aria-valuemin="detailWidth.bounds.min"
      :aria-valuemax="detailWidth.bounds.max"
      :aria-valuenow="detailWidth.width.value"
      data-detail-resize-handle="true"
      @pointerdown="detailWidth.onPointerDown"
      @pointermove="detailWidth.onPointerMove"
      @pointerup="detailWidth.onPointerEnd"
      @pointercancel="detailWidth.onPointerEnd"
      @keydown="detailWidth.onKeydown"
      @dblclick="detailWidth.resetWidth"
    />
    <div :class="[DETAIL_PANE_CLASSES.head, 'base-record-detail__head']">
      <!-- 标题原位编辑：复用共享 InlineTextInput（multiline），与阅读态同字号、同行高、同宽度、同边框与内边距，切换零位移。 -->
      <h2 :class="[DETAIL_PANE_CLASSES.title, 'base-record-detail__title']" data-detail-title="true">
        <InlineTextInput
          v-if="isEditingTitle && detail.titleEntry.value && detail.editController.session.value"
          :model-value="detail.editController.session.value.draft"
          :multiline="true"
          :aria-label="titleEditAria"
          data-detail-title-editor="true"
          @update:model-value="detail.editController.setDraft"
          @commit="handleTitleCommit"
          @cancel="handleCancelEdit"
        />
        <span
          v-else-if="titleEditable"
          class="base-record-detail__title-text base-record-detail__title-text--editable"
          role="button"
          tabindex="0"
          :aria-label="titleEditAria"
          data-detail-title-trigger="true"
          @click="activateTitleEdit"
          @keydown.enter.prevent="activateTitleEdit"
        >{{ headingText }}</span>
        <span v-else class="base-record-detail__title-text">{{ headingText }}</span>
      </h2>

      <div class="base-record-detail__head-actions">
        <IconButton
          size="md"
          variant="ghost"
          :disabled="!detail.nav.value.canPrev"
          :label="tDetail('base.detail.prevAria')"
          data-detail-nav="prev"
          @click="() => void detail.goPrev()"
        >
          <ChevronIcon direction="up" />
        </IconButton>
        <IconButton
          size="md"
          variant="ghost"
          :disabled="!detail.nav.value.canNext"
          :label="tDetail('base.detail.nextAria')"
          data-detail-nav="next"
          @click="() => void detail.goNext()"
        >
          <ChevronIcon direction="down" />
        </IconButton>
        <IconButton
          v-if="showMoreMenu"
          size="md"
          variant="ghost"
          :active="moreMenu !== null"
          :aria-expanded="moreMenu !== null"
          aria-haspopup="menu"
          :label="tDetail('base.detail.moreAria')"
          data-detail-more="true"
          @click="toggleMoreMenu"
        >
          <MoreIcon />
        </IconButton>
        <IconButton
          size="md"
          variant="ghost"
          :label="
            isExpanded
              ? tDetail('base.detail.collapseToSidebarAria')
              : tDetail('base.detail.expandFullPageAria')
          "
          data-detail-toggle-expand="true"
          @click="toggleExpanded"
        >
          <SidebarIcon v-if="isExpanded" class="base-grid__right-pane-icon" />
          <FullscreenIcon v-else />
        </IconButton>
        <IconButton
          size="md"
          variant="ghost"
          :label="tDetail('base.detail.closeAria')"
          data-detail-close="true"
          @click="requestClose"
        >
          <CloseIcon />
        </IconButton>
      </div>
    </div>

    <BaseGridConflictPanel
      v-if="isEditingTitle && detail.editController.session.value?.conflict"
      :conflict="detail.editController.session.value.conflict"
      :draft="detail.editController.session.value.draft"
      :show-draft="true"
      :submitting="detail.editController.session.value.submitting"
      variant="embedded"
      :translate="translate"
      @use-mine="() => void detail.editController.resolveConflictUseMine()"
      @use-latest="detail.editController.resolveConflictUseLatest"
    />
    <p v-else-if="isEditingTitle && titleEditError" class="base-record-detail__error" role="alert">
      {{ titleEditError }}
      <BaseGridOpenConflictButton
        v-if="detail.editController.session.value?.uniqueConflict"
        :translate="translate"
        @open="handleOpenConflictRecord"
      />
    </p>

    <p
      v-if="positionText || detail.record.value?.inTrash"
      :class="[DETAIL_PANE_CLASSES.meta, 'base-record-detail__meta']"
      data-detail-position="true"
    >
      {{ positionText }}
      <span v-if="detail.record.value?.inTrash" class="base-record-detail__trash-badge">
        {{ tDetail('base.detail.inTrash') }}
      </span>
    </p>

    <p
      v-if="detail.loadError.value"
      :class="[DETAIL_PANE_CLASSES.note, 'base-record-detail__note']"
      role="alert"
    >
      {{ detail.loadError.value }}
    </p>
    <p
      v-else-if="detail.notFound.value"
      :class="[DETAIL_PANE_CLASSES.note, 'base-record-detail__note']"
      role="status"
    >
      {{ tDetail('base.detail.notFound') }}
    </p>
    <p v-if="transientEditError" class="base-record-detail__error" role="alert">
      {{ transientEditError }}
    </p>

    <div
      :class="[
        DETAIL_PANE_CLASSES.body,
        'base-record-detail__body',
        { [DETAIL_PANE_CLASSES.stale]: detail.isStale.value },
      ]"
      data-detail-body="true"
    >
      <SkeletonRows
        v-if="detail.loading.value && !detail.record.value"
        :label="tDetail('base.detail.loading')"
        :rows="6"
      />

      <template v-else-if="detail.record.value">
        <BaseRecordDetailTaskSection
          v-if="taskRowState"
          :state="taskRowState"
          :document-titles="outputDocumentTitles"
          :notes="taskNotes"
          :busy="tasks.busyRowId.value === detail.record.value.rowId"
          :notice="
            tasks.taskNotice.value?.rowId === detail.record.value.rowId
              ? tasks.taskNotice.value
              : null
          "
          :submit-return="handleDetailSubmitReturn"
          :submit-approve="handleDetailSubmitApprove"
          :open-conversation="openTaskConversation"
          :translate="translate"
          @approve="handleDetailApprove"
          @request-reclaim="handleDetailRequestReclaim"
          @request-cancel="handleDetailRequestCancel"
          @clear-notice="tasks.clearNotice"
        />

        <section
          :class="[DETAIL_PANE_CLASSES.section, 'base-record-detail__fields-wrap']"
          data-detail-section="fields"
        >
          <h3 v-if="!hasNoFields" :class="DETAIL_PANE_CLASSES.label">
            {{ tDetail('base.detail.fieldsSection') }}
          </h3>
          <div
            v-if="hasNoFields"
            class="base-record-detail__fields-empty"
            data-detail-fields-empty="true"
          >
            <p class="base-record-detail__fields-empty-text">
              {{
                canAddColumn
                  ? tDetail('base.detail.noFieldsHint')
                  : tDetail('base.detail.noFieldsHintReadonly')
              }}
            </p>
            <BaseButton
              v-if="canAddColumn"
              variant="outline"
              size="sm"
              data-detail-add-column="true"
              @click="requestAddColumn"
            >
              <template #icon><AddIcon /></template>
              {{ tDetail('base.detail.addColumn') }}
            </BaseButton>
          </div>

          <div v-if="visibleFieldEntries.length > 0" class="base-record-detail__fields">
            <BaseRecordDetailFieldRow
              v-for="entry in visibleFieldEntries"
              :key="entry.column.id"
              :entry="entry"
              :record="detail.record.value"
              :table="table"
              :editor-registry="editorRegistry"
              :edit-session="detail.editController.session.value"
              :expanded="isExpanded"
              :translate="translate"
              @opened="onReviewFieldOpened"
              @activate="(anchor, press) => activateField(entry.column, anchor, press)"
              @update:draft="detail.editController.setDraft"
              @commit="handleCommit"
              @cancel="handleCancelEdit"
              @resolve-conflict-use-mine="() => void detail.editController.resolveConflictUseMine()"
              @resolve-conflict-use-latest="detail.editController.resolveConflictUseLatest"
              @blur-outside="handleBlurOutside"
              @open-conflict-record="handleOpenConflictRecord"
              @regenerate-field="handleRegenerateField"
            />
          </div>

          <div v-if="hiddenFieldEntries.length > 0" class="base-record-detail__hidden-group">
            <BaseButton
              variant="plain"
              size="sm"
              data-detail-hidden-toggle="true"
              :aria-expanded="hiddenFieldsExpanded"
              @click="hiddenFieldsExpanded = !hiddenFieldsExpanded"
            >
              <template #icon>
                <ChevronIcon :direction="hiddenFieldsExpanded ? 'down' : 'right'" />
              </template>
              {{ hiddenFieldsToggleText }}
            </BaseButton>
            <div
              v-if="hiddenFieldsExpanded"
              class="base-record-detail__fields base-record-detail__fields--hidden"
              data-detail-hidden-fields="true"
            >
              <BaseRecordDetailFieldRow
                v-for="entry in hiddenFieldEntries"
                :key="entry.column.id"
                :entry="entry"
                :record="detail.record.value"
                :table="table"
                :editor-registry="editorRegistry"
                :edit-session="detail.editController.session.value"
                :expanded="isExpanded"
                :translate="translate"
                @opened="onReviewFieldOpened"
                @activate="(anchor, press) => activateField(entry.column, anchor, press)"
                @update:draft="detail.editController.setDraft"
                @commit="handleCommit"
                @cancel="handleCancelEdit"
                @resolve-conflict-use-mine="() => void detail.editController.resolveConflictUseMine()"
                @resolve-conflict-use-latest="detail.editController.resolveConflictUseLatest"
                @blur-outside="handleBlurOutside"
                @open-conflict-record="handleOpenConflictRecord"
                @regenerate-field="handleRegenerateField"
              />
            </div>
          </div>
        </section>

        <BaseRecordDetailBacklinks
          v-if="showBacklinks"
          :key="detail.record.value.rowId"
          :items="detail.backlinks.value"
          :error="detail.backlinksError.value"
          :translate="translate"
          @open="handleBacklinkClick"
        />

        <BaseRecordDetailHistory
          v-if="history.entries.value.length > 0 || history.error.value"
          :entries="history.entries.value"
          :truncated="history.truncated.value"
          :error="history.error.value"
          :can-open-conversation="history.projectId.value !== null"
          :translate="translate"
          @restore="change => void handleHistoryRestore(change)"
          @open-conversation="id => void handleHistoryConversation(id)"
        />
      </template>
    </div>

    <BaseGridEditorPopover
      v-if="detail.editController.session.value?.interactionMode === 'popover' && popoverAnchorEl"
      :session="detail.editController.session.value"
      :table="table"
      :anchor="popoverAnchorEl"
      :layer="isExpanded ? 'portalMenu' : 'popover'"
      :keep-open-on-pointer-down="isInsidePopoverAnchor"
      :can-create-option="Boolean(table.source.columnOperations)"
      :creating-option="creatingInlineOption"
      :creating-linked-row="creatingLinkedRow"
      :translate="translate"
      data-detail-floating-editor="true"
      @update:draft="detail.editController.setDraft"
      @update:draft-value="detail.editController.setDraftValue"
      @update:filter-query="detail.editController.setFilterQuery"
      @commit="handleCommit"
      @commit-value="handleCommitValue"
      @create-option="name => void handleCreateInlineOption(name)"
      @create-linked-row="payload => void handleCreateLinkedRow(payload)"
      @cancel="handleCancelEdit"
      @open-conflict-record="handleOpenConflictRecord"
      @resolve-conflict-use-mine="() => void detail.editController.resolveConflictUseMine()"
      @resolve-conflict-use-latest="detail.editController.resolveConflictUseLatest"
    />

    <BaseGridRowMenu
      :open-menu="moreMenu"
      align="end"
      :can-open-detail="false"
      :can-duplicate="rowActionAvailability.canDuplicate"
      :can-insert-rows="rowActionAvailability.canInsertBelow"
      :can-delete-rows="rowActionAvailability.canDelete"
      :translate="translate"
      @close="moreMenu = null"
      @select-action="action => void handleMoreAction(action)"
    />

    <BaseTaskActionDialogs
      :pending-reclaim="tasks.pendingReclaim.value"
      :pending-return="null"
      :show-return-popover="false"
      :busy="Boolean(tasks.busyRowId.value)"
      :translate="translate"
      @confirm-reclaim="choice => void tasks.confirmReclaim(choice)"
      @cancel="tasks.cancelPendingDialog"
    />
  </aside>
</template>

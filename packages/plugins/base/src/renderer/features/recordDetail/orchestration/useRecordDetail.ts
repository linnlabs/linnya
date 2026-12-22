import { reportDirectCellWrite } from '../../../shared/orchestration/reportDirectCellWrite';
import { useBaseRowSubscription } from '../../rowWindowTransport/useBaseRowSubscription';
import { useFrameBatch } from '@linnya/renderer-ui';
import { buildViewRowQuery } from '../../rowWindowTransport/buildViewRowQuery';
import { errorToString } from '@linnya/foundation';
import type { JsonValue } from '@app/schemas';
import type {
  BaseCellPresentation,
  BaseRowBacklink,
  BaseRowChange,
  BaseRowQuery,
  BaseWindowRow,
} from '@plugin/base/shared';
import {
  computed,
  onScopeDispose,
  shallowRef,
  watch,
  type ComputedRef,
} from 'vue';
import {
  hasEditStampColumn,
  recordTableUndoStep,
  resolveCellEditorRegistration,
  useGridEditController,
  type BaseGridColumn,
  type BaseGridTableSource,
  type BaseQueryRowReader,
  type GridCellEditorRegistry,
  type GridEditSession,
  type GridTranslateFn,
} from '../../grid';
import { formatRecordDetailMessage } from '../definitions/recordDetailMessages';
import type {
  BaseRecordDetailBacklinkItem,
  BaseRecordDetailLoadResult,
  BaseRecordDetailNavigationState,
  BaseRecordDetailPreload,
  BaseRecordDetailSnapshot,
  RecordCompanionRead,
} from '../definitions/recordDetailTypes';
import {
  mergeAllDetailColumns,
  resolveBacklinkFieldLabel,
  splitDetailTitleAndFields,
} from '../functions/recordDetailFields';
import { readRecordCompanions, settleCompanionRead } from './readRecordCompanions';
import { readRecordDetail } from './readRecordDetail';

const MAX_BACKLINK_TITLE_RESOLVES = 24;

export interface UseRecordDetailOptions {
  /** 按当前视图读：本条的位置、上下条。 */
  readonly table: ComputedRef<BaseGridTableSource>;
  /** 按给定查询读：被筛掉的本条、同表的被引用记录按全表读。 */
  readonly tableRows: ComputedRef<BaseQueryRowReader>;
  readonly rowId: ComputedRef<string | null>;
  readonly columns: ComputedRef<readonly BaseGridColumn[]>;
  readonly hiddenColumns: ComputedRef<readonly BaseGridColumn[]>;
  readonly titleColumnId: ComputedRef<string | null>;
  readonly editorRegistry: ComputedRef<GridCellEditorRegistry>;
  readonly translate: ComputedRef<GridTranslateFn>;
  readonly preloaded?: ComputedRef<BaseRecordDetailPreload | null>;
  readonly onSelectRow: (rowId: string) => void;
  /** 回到先前因唯一值冲突离开的记录、那次编辑又接上了；浮层类字段要重新找锚点。 */
  readonly onEditResumed?: (columnId: string) => void;
}

/**
 * 编排记录详情面板的读取、视图内上下条切换、反向引用查询与字段就地编辑。
 * 读写只通过共用定义 `BaseRowWindowSource`，编辑生命周期直接复用网格的 `useGridEditController`。
 */
export function useRecordDetail(options: UseRecordDetailOptions) {
  const allFieldEntries = computed(() =>
    mergeAllDetailColumns(options.columns.value, options.hiddenColumns.value)
  );
  const splitFields = computed(() =>
    splitDetailTitleAndFields(allFieldEntries.value, options.titleColumnId.value)
  );
  const allColumnIds = computed(() => allFieldEntries.value.map(entry => entry.column.id));

  const record = shallowRef<BaseWindowRow | null>(null);
  // 与 record 同时换；record 会被就地编辑更新，它保留读取当时的版本，附属内容据此判断是否要重读。
  const snapshot = shallowRef<BaseRecordDetailSnapshot | null>(null);
  const loading = shallowRef(false);
  const isStale = shallowRef(false);
  const loadError = shallowRef<string | null>(null);
  const notFound = shallowRef(false);
  const nav = shallowRef<BaseRecordDetailNavigationState>({
    index: null,
    total: 0,
    canPrev: false,
    canNext: false,
  });
  // 位置是否已由读取结果确认；首读完成前保持 false，避免把“尚未读完”误报成“不在当前结果中”。
  const navResolved = shallowRef(false);

  const backlinks = shallowRef<readonly BaseRecordDetailBacklinkItem[]>([]);
  const backlinksError = shallowRef<string | null>(null);
  const backlinksAvailable = computed(() => Boolean(options.table.value.source.readBacklinks));

  let loadGeneration = 0;
  let backlinksGeneration = 0;
  let pendingRefresh = false;
  let lastConsumedPreloadToken: number | null = null;
  let preloadedSwitch: BaseRecordDetailLoadResult | null = null;
  // 网格里去看占用记录时编辑器留在原格，输入不丢。详情只有一块地方，换到占用记录就得收起编辑器，
  // 所以把这次编辑按记录放下，换回来再接上。关掉详情等于放弃，与关面板时正在编辑一样。
  const parkedEdits = new Map<string, GridEditSession>();

  const sourceRef = computed(() => options.table.value.source);
  const containerIdRef = computed(() => options.table.value.containerId);

  const rowQuery = computed(() => buildViewRowQuery(options.table.value));

  function applyConfirmedWrite(
    rowId: string,
    columnId: string,
    value: JsonValue,
    version: number
  ): void {
    const existing = record.value;
    if (!existing || existing.rowId !== rowId) return;
    let nextPresentation: BaseWindowRow['presentation'];
    if (existing.presentation) {
      const rest: Record<string, BaseCellPresentation> = {};
      for (const [key, entry] of Object.entries(existing.presentation)) {
        if (key !== columnId) rest[key] = entry;
      }
      if (Object.keys(rest).length > 0) nextPresentation = rest;
    }
    const nextSources = existing.sources
      ? { ...existing.sources, [columnId]: { kind: 'user' as const } }
      : undefined;
    record.value = {
      rowId: existing.rowId,
      version,
      cells: { ...existing.cells, [columnId]: value },
      ...(nextSources ? { sources: nextSources } : {}),
      ...(existing.inTrash !== undefined ? { inTrash: existing.inTrash } : {}),
      ...(nextPresentation ? { presentation: nextPresentation } : {}),
    };
  }

  const editController = useGridEditController({
    source: sourceRef,
    tableRows: options.tableRows,
    containerId: containerIdRef,
    registry: options.editorRegistry,
    getRow: () => record.value ?? undefined,
    applyConfirmedWrite,
    // 详情内的失败留在面板。用户也能在这里补写网格中失败的同一格。
    onDirectWriteResult(containerId, rowId, columnId, error) {
      if (!error) reportDirectCellWrite(containerId, rowId, columnId, null);
    },
    onCellWriteCommitted: edit => {
      recordTableUndoStep(containerIdRef.value, { kind: 'cellWrites', cells: [edit] });
    },
    refreshAfterMissingRow: () => {
      if (options.rowId.value) void loadRecord(options.rowId.value, false);
    },
    refreshAfterStructuredWrite: () => {
      if (options.rowId.value) void loadRecord(options.rowId.value, false);
    },
    translate: options.translate,
  });

  async function resolveBacklinkItem(
    link: BaseRowBacklink,
    index: number
  ): Promise<BaseRecordDetailBacklinkItem> {
    const fieldLabel = resolveBacklinkFieldLabel(
      link.fieldId,
      allFieldEntries.value,
      link.fieldLabel
    );
    const untitled = formatRecordDetailMessage(options.translate.value, 'base.detail.untitled');

    if (link.source) {
      const inSameTable = link.source.containerId === options.table.value.containerId;
      return {
        rowId: link.source.rowId || link.id,
        fieldId: link.fieldId,
        fieldLabel,
        title: link.source.rowTitle.trim() || untitled,
        inSameTable,
        navigable: true,
        ...(inSameTable ? {} : { tableName: link.source.tableName }),
        source: link.source,
        ...(link.source.side ? { side: link.source.side } : {}),
        staleSince: link.source.staleSince ?? null,
      };
    }

    const titleCol = splitFields.value.titleEntry?.column;
    if (!titleCol || index >= MAX_BACKLINK_TITLE_RESOLVES) {
      return {
        rowId: link.id,
        fieldId: link.fieldId,
        fieldLabel,
        title: link.id,
        inSameTable: false,
        navigable: false,
        staleSince: null,
      };
    }

    const containerQuery: BaseRowQuery = {
      containerId: options.table.value.containerId,
      sorts: [],
    };
    try {
      const located = await options.tableRows.value.locate(containerQuery, link.id);
      if (located === null) {
        return {
          rowId: link.id,
          fieldId: link.fieldId,
          fieldLabel,
          title: link.id,
          inSameTable: false,
          navigable: false,
          staleSince: null,
        };
      }
      const win = await options.tableRows.value.readWindow({
        ...containerQuery,
        columnIds: [titleCol.id],
        window: { kind: 'range', start: located, limit: 1 },
      });
      const hit = win.rows[0];
      const reg = resolveCellEditorRegistration(options.editorRegistry.value, titleCol.type);
      const formatted = hit
        ? reg
            .formatDisplay(hit.cells[titleCol.id], {
              column: titleCol,
              presentationText: hit.presentation?.[titleCol.id]?.text,
              translate: options.translate.value,
            })
            .trim()
        : '';
      return {
        rowId: link.id,
        fieldId: link.fieldId,
        fieldLabel,
        title: formatted || untitled,
        inSameTable: true,
        navigable: true,
        staleSince: null,
      };
    } catch {
      return {
        rowId: link.id,
        fieldId: link.fieldId,
        fieldLabel,
        title: link.id,
        inSameTable: false,
        navigable: false,
        staleSince: null,
      };
    }
  }

  async function showBacklinks(
    read: RecordCompanionRead<readonly BaseRowBacklink[]> | null
  ): Promise<void> {
    const myGen = ++backlinksGeneration;
    if (!read?.ok) {
      backlinks.value = [];
      backlinksError.value = read
        ? formatRecordDetailMessage(options.translate.value, 'base.detail.backlinksLoadFailed', {
            reason: errorToString(read.error),
          })
        : null;
      return;
    }
    const seen = new Set<string>();
    const deduped = read.value.filter(item => {
      const key = `${item.id}:${item.fieldId}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    const resolved = await Promise.all(deduped.map((item, idx) => resolveBacklinkItem(item, idx)));
    if (myGen !== backlinksGeneration) return;
    backlinks.value = resolved;
    backlinksError.value = null;
  }

  /** 别的行改了关系：只重读当前记录的被引用，读完再替换。 */
  async function refreshBacklinks(): Promise<void> {
    const read = options.table.value.source.readBacklinks;
    const shown = snapshot.value;
    if (!read || !shown) return;
    const outcome = await settleCompanionRead(read(shown.containerId, shown.rowId));
    if (snapshot.value === shown) await showBacklinks(outcome);
  }

  function applyLoadedResult(result: BaseRecordDetailLoadResult): void {
    if (result.notFound || !result.row) {
      record.value = null;
      snapshot.value = null;
      notFound.value = true;
      nav.value = result.nav;
      navResolved.value = false;
      return;
    }
    // 换到另一条时，上一条的被引用不能留在新记录下面；同一条重读则保留到新结果到达。
    if (snapshot.value?.rowId !== result.rowId) backlinks.value = [];
    record.value = result.row;
    snapshot.value = {
      containerId: options.table.value.containerId,
      rowId: result.rowId,
      version: result.row.version,
      companions: result.companions,
    };
    void showBacklinks(result.companions.backlinks);
    notFound.value = false;
    nav.value = result.nav;
    navResolved.value = true;
    resumeParkedEdit(result.rowId);
  }

  function resumeParkedEdit(rowId: string): void {
    const parked = parkedEdits.get(rowId);
    if (!parked) return;
    parkedEdits.delete(rowId);
    const column = allFieldEntries.value.find(entry => entry.column.id === parked.columnId)?.column;
    if (!column) return;
    editController.resumeEdit({ ...parked, column });
    options.onEditResumed?.(column.id);
  }

  /**
   * 换到占用了这个唯一值的记录。先读到再换：它不在当前筛选结果里也能按全表读到；
   * 真读不到就抛出原因，面板停在原处，输入的内容还在。返回是否换了过去。
   */
  async function openConflictRecord(): Promise<boolean> {
    const editing = editController.session.value;
    if (!editing?.uniqueConflict) return false;
    const result = await readRecordDetail({
      table: options.table.value,
      tableRows: options.tableRows.value,
      rowId: editing.uniqueConflict.rowId,
      columnIds: allColumnIds.value,
      // 读取期间又改了草稿、取消了或换了记录，就不再跳走。
      isStale: () => editController.session.value !== editing,
    });
    if (!result) return false;
    if (result.notFound)
      throw new Error(formatRecordDetailMessage(options.translate.value, 'base.detail.notFound'));
    parkedEdits.set(editing.rowId, editing);
    preloadedSwitch = result;
    options.onSelectRow(result.rowId);
    return true;
  }

  function applyLoadFailure(error: unknown): void {
    if (!record.value) navResolved.value = false;
    loadError.value = formatRecordDetailMessage(
      options.translate.value,
      'base.detail.loadFailed',
      { reason: errorToString(error) }
    );
  }

  async function loadRecord(targetRowId: string, markStale: boolean): Promise<void> {
    const myGen = ++loadGeneration;
    loadError.value = null;
    notFound.value = false;

    if (preloadedSwitch && preloadedSwitch.rowId === targetRowId) {
      const cached = preloadedSwitch;
      preloadedSwitch = null;
      applyLoadedResult(cached);
      loading.value = false;
      isStale.value = false;
      return;
    }

    const externalPreload = options.preloaded?.value;
    if (
      externalPreload &&
      externalPreload.token !== lastConsumedPreloadToken &&
      externalPreload.rowId === targetRowId
    ) {
      lastConsumedPreloadToken = externalPreload.token;
      if (externalPreload.kind === 'loaded') {
        applyLoadedResult(externalPreload.result);
        loading.value = false;
        isStale.value = false;
        return;
      }
      if (externalPreload.kind === 'error') {
        record.value = null;
        snapshot.value = null;
        notFound.value = false;
        nav.value = { index: null, total: 0, canPrev: false, canNext: false };
        applyLoadFailure(externalPreload.error);
        loading.value = false;
        isStale.value = false;
        return;
      }
      // 慢读兜底移交过来的在途读取：直接复用该 Promise，不再重复请求数据源。
      loading.value = true;
      isStale.value = markStale && record.value !== null && record.value.rowId !== targetRowId;
      if (!record.value) navResolved.value = false;
      try {
        const result = await externalPreload.promise;
        if (myGen !== loadGeneration || !result) return;
        applyLoadedResult(result);
      } catch (error) {
        if (myGen !== loadGeneration) return;
        applyLoadFailure(error);
      } finally {
        if (myGen === loadGeneration) {
          loading.value = false;
          isStale.value = false;
        }
      }
      return;
    }

    loading.value = true;
    isStale.value = markStale && record.value !== null && record.value.rowId !== targetRowId;
    if (!record.value) navResolved.value = false;

    try {
      const result = await readRecordDetail({
        table: options.table.value,
        tableRows: options.tableRows.value,
        rowId: targetRowId,
        columnIds: allColumnIds.value,
        isStale: () => myGen !== loadGeneration,
      });
      if (myGen !== loadGeneration || !result) return;
      applyLoadedResult(result);
    } catch (error) {
      if (myGen !== loadGeneration) return;
      applyLoadFailure(error);
    } finally {
      if (myGen === loadGeneration) {
        loading.value = false;
        isStale.value = false;
      }
    }
  }

  async function navigateBy(delta: -1 | 1): Promise<boolean> {
    const current = nav.value;
    if (current.index === null) return false;
    const nextIdx = current.index + delta;
    if (nextIdx < 0 || nextIdx >= current.total) return false;

    const viewQuery = rowQuery.value;
    try {
      const win = await options.table.value.source.readWindow({
        ...viewQuery,
        columnIds: allColumnIds.value,
        window: { kind: 'range', start: nextIdx, limit: 1 },
      });
      const nextRow = win.rows[0];
      if (!nextRow) return false;
      const companions = await readRecordCompanions(options.table.value, nextRow.rowId);
      editController.cancelEdit();
      preloadedSwitch = {
        rowId: nextRow.rowId,
        row: nextRow,
        nav: {
          index: nextIdx,
          total: current.total,
          canPrev: nextIdx > 0,
          canNext: nextIdx + 1 < current.total,
        },
        notFound: false,
        companions,
      };
      const sameRow = nextRow.rowId === options.rowId.value;
      options.onSelectRow(nextRow.rowId);
      if (sameRow && preloadedSwitch) {
        // 同一行出现在相邻多选组时，rowId 未变化不会触发 watch，直接原地接纳新位置与预读行。
        void loadRecord(nextRow.rowId, false);
      }
      return true;
    } catch {
      return false;
    }
  }

  const reloadFrame = useFrameBatch(() => void refreshBacklinks());

  function handleRowChange(change: BaseRowChange): void {
    const activeId = options.rowId.value;
    if (!activeId || change.containerId !== options.table.value.containerId) return;
    // 正在编辑本记录时推迟刷新，守住草稿、焦点与起始版本（待提交成功或取消后再刷新）。
    if (editController.session.value && editController.session.value.rowId === activeId) {
      pendingRefresh = true;
      return;
    }
    if (change.rowId === activeId) {
      if (
        record.value &&
        record.value.rowId === activeId &&
        record.value.version >= change.version &&
        !hasEditStampColumn(allFieldEntries.value.map(entry => entry.column))
      ) {
        return;
      }
      void loadRecord(activeId, false);
      return;
    }
    // 其他行的关系改动可能影响当前记录的“被引用”列表，温和刷新反查。
    reloadFrame.request();
  }

  useBaseRowSubscription(options.table, handleRowChange, () => Boolean(options.rowId.value));

  watch(
    () => editController.session.value,
    (session, prev) => {
      if (prev && !session && pendingRefresh && options.rowId.value) {
        pendingRefresh = false;
        void loadRecord(options.rowId.value, false);
      }
    }
  );

  watch(
    [
      options.rowId,
      () => options.table.value.source,
      () => options.table.value.containerId,
      () => options.table.value.filter,
      () => options.table.value.sorts,
      () => options.table.value.windowRevision,
      allColumnIds,
    ],
    ([nextRowId], [prevRowId]) => {
      if (nextRowId !== prevRowId) {
        editController.cancelEdit();
        pendingRefresh = false;
      }
      reloadFrame.cancel();
      if (!nextRowId) {
        parkedEdits.clear();
        loadGeneration += 1;
        backlinksGeneration += 1;
        record.value = null;
        snapshot.value = null;
        backlinks.value = [];
        loadError.value = null;
        notFound.value = false;
        nav.value = { index: null, total: 0, canPrev: false, canNext: false };
        navResolved.value = false;
        return;
      }
      void loadRecord(nextRowId, nextRowId !== prevRowId);
    },
    { immediate: true, deep: true }
  );

  // 分组视图中原地重定位到同一行的另一处时，rowId 不变，通过新的预读快照通知面板接纳新位置。
  watch(
    () => options.preloaded?.value,
    preload => {
      if (
        !preload ||
        preload.token === lastConsumedPreloadToken ||
        !options.rowId.value ||
        preload.rowId !== options.rowId.value
      ) {
        return;
      }
      void loadRecord(preload.rowId, false);
    }
  );

  onScopeDispose(() => {
    loadGeneration += 1;
    backlinksGeneration += 1;
  });

  return {
    allFieldEntries,
    titleEntry: computed(() => splitFields.value.titleEntry),
    fieldEntries: computed(() => splitFields.value.fieldEntries),
    record,
    snapshot,
    loading,
    isStale,
    loadError,
    notFound,
    nav,
    navResolved,
    backlinks,
    backlinksError,
    backlinksAvailable,
    editController,
    applyConfirmedWrite,
    openConflictRecord,
    goPrev: () => navigateBy(-1),
    goNext: () => navigateBy(1),
    reload: () => {
      if (options.rowId.value) return loadRecord(options.rowId.value, false);
      return Promise.resolve();
    },
  };
}

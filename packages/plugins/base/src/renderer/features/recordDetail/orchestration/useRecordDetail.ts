import { useBaseRowSubscription } from '../../rowWindowTransport/useBaseRowSubscription';
import { useFrameBatch } from '@linnya/renderer-ui';
import { buildViewRowQuery } from '../../rowWindowTransport/buildViewRowQuery';
import { errorToString } from '@linnya/foundation';
import type { JsonValue } from '@app/schemas';
import type { BaseRowBacklink, BaseRowChange, BaseRowQuery, BaseWindowRow } from '@plugin/base/shared';
import {
  computed,
  onScopeDispose,
  shallowRef,
  watch,
  type ComputedRef,
} from 'vue';
import {
  recordTableUndoStep,
  resolveCellEditorRegistration,
  useGridEditController,
  type BaseGridColumn,
  type BaseGridTableSource,
  type GridCellEditorRegistry,
  type GridTranslateFn,
} from '../../grid';
import { formatRecordDetailMessage } from '../definitions/recordDetailMessages';
import type {
  BaseRecordDetailBacklinkItem,
  BaseRecordDetailNavigationState,
} from '../definitions/recordDetailTypes';
import {
  mergeAllDetailColumns,
  resolveBacklinkFieldLabel,
  splitDetailTitleAndFields,
} from '../functions/recordDetailFields';

const MAX_BACKLINK_TITLE_RESOLVES = 24;

export interface UseRecordDetailOptions {
  readonly table: ComputedRef<BaseGridTableSource>;
  readonly rowId: ComputedRef<string | null>;
  readonly columns: ComputedRef<readonly BaseGridColumn[]>;
  readonly hiddenColumns: ComputedRef<readonly BaseGridColumn[]>;
  readonly editorRegistry: ComputedRef<GridCellEditorRegistry>;
  readonly translate: ComputedRef<GridTranslateFn>;
  readonly onSelectRow: (rowId: string) => void;
}

/**
 * 编排记录详情面板的读取、视图内上下条切换、反向引用查询与字段就地编辑。
 * 读写只通过共用定义 `BaseRowWindowSource`，编辑生命周期直接复用网格的 `useGridEditController`。
 */
export function useRecordDetail(options: UseRecordDetailOptions) {
  const allFieldEntries = computed(() =>
    mergeAllDetailColumns(options.columns.value, options.hiddenColumns.value)
  );
  const splitFields = computed(() => splitDetailTitleAndFields(allFieldEntries.value));
  const allColumnIds = computed(() => allFieldEntries.value.map(entry => entry.column.id));

  const record = shallowRef<BaseWindowRow | null>(null);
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

  const backlinks = shallowRef<readonly BaseRecordDetailBacklinkItem[]>([]);
  const backlinksLoading = shallowRef(false);
  const backlinksError = shallowRef<string | null>(null);
  const backlinksAvailable = computed(() => Boolean(options.table.value.source.readBacklinks));

  let loadGeneration = 0;
  let backlinksGeneration = 0;
  let pendingRefresh = false;
  let preloadedSwitch: {
    readonly row: BaseWindowRow;
    readonly index: number;
    readonly total: number;
  } | null = null;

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
      const rest: Record<string, { readonly text: string; readonly sortKey: string | number | null }> =
        {};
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
    containerId: containerIdRef,
    registry: options.editorRegistry,
    getRow: () => record.value ?? undefined,
    applyConfirmedWrite,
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
      const located = await options.table.value.source.locate(containerQuery, link.id);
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
      const win = await options.table.value.source.readWindow({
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

  async function loadBacklinks(targetRowId: string): Promise<void> {
    const fn = options.table.value.source.readBacklinks;
    const myGen = ++backlinksGeneration;
    backlinksError.value = null;
    if (!fn) {
      backlinks.value = [];
      backlinksLoading.value = false;
      return;
    }
    backlinksLoading.value = true;
    try {
      const raw = await fn(options.table.value.containerId, targetRowId);
      if (myGen !== backlinksGeneration) return;
      const seen = new Set<string>();
      const deduped = raw.filter(item => {
        const key = `${item.id}:${item.fieldId}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
      const resolved = await Promise.all(
        deduped.map((item, idx) => resolveBacklinkItem(item, idx))
      );
      if (myGen !== backlinksGeneration) return;
      backlinks.value = resolved;
    } catch (error) {
      if (myGen !== backlinksGeneration) return;
      backlinks.value = [];
      backlinksError.value = formatRecordDetailMessage(
        options.translate.value,
        'base.detail.backlinksLoadFailed',
        { reason: errorToString(error) }
      );
    } finally {
      if (myGen === backlinksGeneration) backlinksLoading.value = false;
    }
  }

  async function loadRecord(targetRowId: string, markStale: boolean): Promise<void> {
    const myGen = ++loadGeneration;
    loadError.value = null;
    notFound.value = false;

    if (preloadedSwitch && preloadedSwitch.row.rowId === targetRowId) {
      const cached = preloadedSwitch;
      preloadedSwitch = null;
      record.value = cached.row;
      nav.value = {
        index: cached.index,
        total: cached.total,
        canPrev: cached.index > 0,
        canNext: cached.index + 1 < cached.total,
      };
      loading.value = false;
      isStale.value = false;
      void loadBacklinks(targetRowId);
      return;
    }

    loading.value = true;
    isStale.value = markStale && record.value !== null && record.value.rowId !== targetRowId;

    const colIds = allColumnIds.value;
    const viewQuery = rowQuery.value;
    const containerQuery: BaseRowQuery = {
      containerId: options.table.value.containerId,
      sorts: [],
    };

    try {
      const [viewIdx, total] = await Promise.all([
        options.table.value.source.locate(viewQuery, targetRowId),
        options.table.value.source.count(viewQuery),
      ]);
      if (myGen !== loadGeneration) return;

      let loadedRow: BaseWindowRow | null = null;
      if (viewIdx !== null) {
        const win = await options.table.value.source.readWindow({
          ...viewQuery,
          columnIds: colIds,
          window: { kind: 'range', start: viewIdx, limit: 1 },
        });
        if (myGen !== loadGeneration) return;
        loadedRow = win.rows[0] ?? null;
      } else {
        // 若当前记录已被筛选条件排除，仍按容器全表回读，避免已打开的详情突然失踪。
        const fallbackIdx = await options.table.value.source.locate(containerQuery, targetRowId);
        if (myGen !== loadGeneration) return;
        if (fallbackIdx !== null) {
          const win = await options.table.value.source.readWindow({
            ...containerQuery,
            columnIds: colIds,
            window: { kind: 'range', start: fallbackIdx, limit: 1 },
          });
          if (myGen !== loadGeneration) return;
          loadedRow = win.rows[0] ?? null;
        }
      }

      if (!loadedRow || loadedRow.rowId !== targetRowId) {
        record.value = null;
        notFound.value = true;
        nav.value = { index: null, total, canPrev: false, canNext: false };
      } else {
        record.value = loadedRow;
        nav.value = {
          index: viewIdx,
          total,
          canPrev: viewIdx !== null && viewIdx > 0,
          canNext: viewIdx !== null && viewIdx + 1 < total,
        };
      }
      void loadBacklinks(targetRowId);
    } catch (error) {
      if (myGen !== loadGeneration) return;
      loadError.value = formatRecordDetailMessage(
        options.translate.value,
        'base.detail.loadFailed',
        { reason: errorToString(error) }
      );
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
      editController.cancelEdit();
      preloadedSwitch = { row: nextRow, index: nextIdx, total: current.total };
      options.onSelectRow(nextRow.rowId);
      return true;
    } catch {
      return false;
    }
  }

  const reloadFrame = useFrameBatch(() => { if (options.rowId.value) void loadBacklinks(options.rowId.value); });

  function handleRowChange(change: BaseRowChange): void {
    const activeId = options.rowId.value;
    if (!activeId || change.containerId !== options.table.value.containerId) return;
    // 正在编辑本记录时推迟刷新，守住草稿、焦点与起始版本（待提交成功或取消后再刷新）。
    if (editController.session.value && editController.session.value.rowId === activeId) {
      pendingRefresh = true;
      return;
    }
    if (change.rowId === activeId) {
      if (record.value && record.value.rowId === activeId && record.value.version >= change.version) {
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
        loadGeneration += 1;
        backlinksGeneration += 1;
        record.value = null;
        backlinks.value = [];
        loadError.value = null;
        notFound.value = false;
        nav.value = { index: null, total: 0, canPrev: false, canNext: false };
        return;
      }
      void loadRecord(nextRowId, nextRowId !== prevRowId);
    },
    { immediate: true, deep: true }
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
    loading,
    isStale,
    loadError,
    notFound,
    nav,
    backlinks,
    backlinksLoading,
    backlinksError,
    backlinksAvailable,
    editController,
    applyConfirmedWrite,
    goPrev: () => navigateBy(-1),
    goNext: () => navigateBy(1),
    reload: () => {
      if (options.rowId.value) return loadRecord(options.rowId.value, false);
      return Promise.resolve();
    },
  };
}

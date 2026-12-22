import type { BaseWindowRow } from '@plugin/base/shared';
import type { JsonValue } from '@app/schemas';
import { computed, shallowRef, watch } from 'vue';
import type { GridRenderedRowItem, GridRuntimeOptions } from '../definitions/gridRuntime';
import { locateAfterGroupCollapse, type GridGroupSection } from '../functions/gridGrouping';
import { buildViewRowQuery } from '../../rowWindowTransport/buildViewRowQuery';
import type { ViewportDemand } from '../functions/rowWindowCache';
import { hasEditStampColumn } from '../functions/systemColumns';
import { useGridColumnLayout } from './useGridColumnLayout';
import { useGridGrouping } from './useGridGrouping';
import { useGridViewportScroll } from './useGridViewportScroll';
import { useOptimisticRowMove } from './useOptimisticRowMove';
import { useRowWindowController } from './useRowWindowController';
import type { useGridSelectionAndKeyboard } from './useGridSelectionAndKeyboard';
import type { ColumnWidthPreview } from './useGridStructureOps';

type Selection = Pick<
  ReturnType<typeof useGridSelectionAndKeyboard>,
  'moveSelectionRows' | 'prepareWindowSelection' | 'adoptGroupCollapse'
>;

export function useGridDataWindow(
  options: Pick<
    GridRuntimeOptions,
    | 'table'
    | 'columns'
    | 'showAddColumn'
    | 'editorRegistry'
    | 'hiddenColumns'
    | 'frozenColumnCount'
    | 'rowHeight'
    | 'bottomInset'
    | 'groupColumnId'
    | 'groupDateUnit'
    | 'collapsedGroupKeys'
    | 'onUpdateCollapsedGroupKeys'
    | 'prefetchEnabled'
    | 'onCellWriteConfirmed'
  > & {
    // 行窗口发布发生在异步读取之后；键盘装配使用同一个数据窗口解释光标位置。
    selection: () => Selection;
    onStatisticsDataChanged: () => void;
  }
) {
  const viewportRef = shallowRef<HTMLDivElement | null>(null);
  const viewportWidth = shallowRef(0);
  const scrollLeft = shallowRef(0);
  const columnWidthPreviewRef = shallowRef<ColumnWidthPreview | null>(null);
  // 行号固定格宽随最大行号位数变化；记录总数要等行窗口与分组建好后才算得出，这里先占位，下方同步写入。
  const maxRowNumber = shallowRef(0);

  const sourceRef = computed(() => options.table.value.source);
  const containerIdRef = computed(() => options.table.value.containerId);
  const filterRef = computed(() => options.table.value.filter);
  const emptySorts = [] as const;
  const sortsRef = computed(() => options.table.value.sorts ?? emptySorts);
  const groupColumnIdRef = computed(
    () => options.groupColumnId?.value ?? options.table.value.groupColumnId
  );
  const groupDateUnitRef = computed(
    () => options.groupDateUnit?.value ?? options.table.value.groupDateUnit
  );
  const queryIdentity = computed(() => options.table.value.rowQueryKey ?? sourceRef.value);
  const windowRevision = computed(() => options.table.value.windowRevision);
  const wantsGrouping = computed(() => Boolean(groupColumnIdRef.value && sourceRef.value.groups));
  const displayedGroupMode = shallowRef(false);
  const displayGrouped = computed(() => displayedGroupMode.value);
  const viewIdRef = computed(
    () => options.table.value.viewId ?? options.table.value.source.layoutTarget?.viewId ?? null
  );
  const collapsedGroupKeysRef = computed(() => options.collapsedGroupKeys?.value);

  const columnLayout = useGridColumnLayout({
    table: options.table,
    columns: options.columns,
    showAddColumn: options.showAddColumn,
    frozenColumnCount: options.frozenColumnCount,
    maxRowNumber,
    editorRegistry: options.editorRegistry,
    viewportRef,
    viewportWidth,
    scrollLeft,
    columnWidthPreview: columnWidthPreviewRef,
  });

  const activeGroupColumn = computed(() => {
    const id = groupColumnIdRef.value;
    if (!id) return undefined;
    return (
      columnLayout.resolvedColumns.value.find(c => c.id === id) ??
      options.hiddenColumns?.value?.find(c => c.id === id)
    );
  });

  // 列宽、行高等布局保存会替换 table 对象，只有查询维度变化才应重新取行。
  const flatQuery = computed(() => buildViewRowQuery({
    containerId: containerIdRef.value, filter: filterRef.value, sorts: sortsRef.value,
  }));
  const optimisticMove = useOptimisticRowMove({
    sectionStart: keyId =>
      grouping.sections.value.find(section => section.keyId === keyId && !section.collapsed)
        ?.firstDataFlatIndex,
    moveSelection: moveIndex => options.selection().moveSelectionRows(moveIndex),
  });
  const showsEditStamp = () => hasEditStampColumn(columnLayout.resolvedColumns.value);
  const windowController = useRowWindowController({
    source: sourceRef,
    query: flatQuery,
    identity: queryIdentity,
    windowRevision,
    enabled: computed(() => !wantsGrouping.value),
    prefetchEnabled: options.prefetchEnabled,
    viewportFor,
    prepareSelection: window => options.selection().prepareWindowSelection(window),
    deferRefresh: optimisticMove.deferRefresh,
    showsEditStamp,
    onPublish() {
      optimisticMove.acceptWindow();
      if (displayGrouped.value) grouping.release();
      displayedGroupMode.value = false;
      requestCurrentWindow();
    },
  });

  const grouping = useGridGrouping({
    source: sourceRef,
    containerId: containerIdRef,
    viewId: viewIdRef,
    filter: filterRef,
    sorts: sortsRef,
    groupColumnId: groupColumnIdRef,
    groupColumn: activeGroupColumn,
    groupDateUnit: groupDateUnitRef,
    collapsedGroupKeys: collapsedGroupKeysRef,
    onCollapsedGroupKeysChange: options.onUpdateCollapsedGroupKeys,
    prefetchEnabled: options.prefetchEnabled,
    identity: queryIdentity,
    windowRevision,
    viewportFor,
    prepareSelection: window => options.selection().prepareWindowSelection(window),
    deferRefresh: optimisticMove.deferRefresh,
    showsEditStamp,
    onLocalLayoutChange(previous, next) {
      options
        .selection()
        .adoptGroupCollapse(address => locateAfterGroupCollapse(previous, next, address.rowIndex));
    },
    onPublish() {
      optimisticMove.acceptWindow();
      displayedGroupMode.value = true;
      requestCurrentWindow();
    },
  });

  const effectiveRowCount = computed(() =>
    displayGrouped.value ? grouping.totalFlatRows.value : windowController.rowCount.value
  );

  const effectiveRevision = computed(() =>
    displayGrouped.value ? grouping.revision.value : windowController.revision.value
  );

  function getRowAtFlatIndex(flatIndex: number): BaseWindowRow | undefined {
    return displayGrouped.value
      ? grouping.getDataRow(flatIndex, optimisticMove.sourceIndex)
      : windowController.getRow(optimisticMove.sourceIndex(flatIndex));
  }

  // 后端已删除但宿主布局尚未重载时暂存列 ID，避免旧投影立即触发 readWindow 抛出缺列错误。
  const pendingRemovedColumnIds = new Set<string>();

  watch(columnLayout.allColumnIds, ids => {
    if (pendingRemovedColumnIds.size === 0) return;
    const activeIds = new Set(ids);
    for (const removedId of pendingRemovedColumnIds) {
      if (!activeIds.has(removedId)) {
        pendingRemovedColumnIds.delete(removedId);
      }
    }
  });

  function applyConfirmedWriteUnified(
    rowId: string,
    columnId: string,
    value: JsonValue,
    version: number
  ): boolean {
    const applied = displayGrouped.value
      ? grouping.applyConfirmedCellWrite(rowId, columnId, value, version)
      : windowController.applyConfirmedCellWrite(rowId, columnId, value, version);
    options.onCellWriteConfirmed?.(rowId, columnId, version);
    options.onStatisticsDataChanged();
    return applied;
  }

  function refreshActiveRows(): void {
    if (wantsGrouping.value) {
      if (!pendingRemovedColumnIds.has(groupColumnIdRef.value ?? '')) {
        void grouping.reloadGroups();
      }
    } else {
      void windowController.refresh();
    }
    requestCurrentWindow();
    options.onStatisticsDataChanged();
  }

  const groupHeaderIndices = computed<readonly number[]>(() =>
    displayGrouped.value ? grouping.sections.value.map(section => section.headerFlatIndex) : []
  );

  const viewportScroll = useGridViewportScroll({
    viewportRef,
    viewportWidth,
    scrollLeft,
    rowCount: effectiveRowCount,
    rowHeight: options.rowHeight,
    bottomInset: options.bottomInset,
    groupHeaderIndices,
    resolvedColumns: columnLayout.resolvedColumns,
    columnSplit: columnLayout.columnSplit,
    horizontalMetrics: columnLayout.horizontalMetrics,
    onViewportResized: columnLayout.measureColumns,
  });

  const renderedRows = computed<readonly GridRenderedRowItem[]>(() => {
    void effectiveRevision.value;
    if (displayGrouped.value) {
      const out: GridRenderedRowItem[] = [];
      for (const slot of viewportScroll.rowWindow.value.items) {
        const resolved = grouping.resolveFlatRow(slot.index, optimisticMove.sourceIndex);
        if (!resolved) continue;
        if (resolved.kind === 'group-header') {
          out.push({ kind: 'group-header', slot, section: resolved.section });
        } else {
          out.push({
            kind: 'data',
            slot,
            rowNumber: resolved.section.dataStartIndex + resolved.rowIndexInGroup + 1,
            record: resolved.record,
          });
        }
      }
      return out;
    }
    return viewportScroll.rowWindow.value.items.map(slot => ({
      kind: 'data' as const,
      slot,
      rowNumber: slot.index + 1,
      record: getRowAtFlatIndex(slot.index),
    }));
  });

  function windowColumns(): readonly string[] {
    const ids = columnLayout.projectedColumnIds.value;
    return pendingRemovedColumnIds.size ? ids.filter(id => !pendingRemovedColumnIds.has(id)) : ids;
  }

  function viewportFor(totalRows: number, sections?: readonly GridGroupSection[]): ViewportDemand {
    const { visibleFirst, visibleLast, renderFirst, renderLast } = viewportScroll.windowFor(
      totalRows,
      sections?.map(section => section.headerFlatIndex)
    );
    return {
      totalRows,
      visibleFirst,
      visibleLast,
      renderFirst,
      renderLast,
      columnIds: windowColumns(),
    };
  }

  function requestCurrentWindow(): void {
    const { visibleFirst, visibleLast, renderFirst, renderLast } = viewportScroll.rowWindow.value;
    const payload = {
      totalRows: effectiveRowCount.value,
      visibleFirst,
      visibleLast,
      renderFirst,
      renderLast,
      columnIds: windowColumns(),
    };
    if (displayGrouped.value) grouping.syncViewport(payload);
    else windowController.syncViewport(payload);
  }

  watch(
    [
      () => viewportScroll.rowWindow.value.visibleFirst,
      () => viewportScroll.rowWindow.value.visibleLast,
      () => viewportScroll.rowWindow.value.renderFirst,
      () => viewportScroll.rowWindow.value.renderLast,
      columnLayout.projectedColumnSignature,
      effectiveRowCount,
      displayGrouped,
      grouping.sections,
    ],
    requestCurrentWindow,
    { immediate: true }
  );

  const totalRecordCount = computed(() =>
    displayGrouped.value
      ? grouping.recordCount.value
      : windowController.rowCount.value
  );
  watch(
    totalRecordCount,
    count => {
      maxRowNumber.value = count;
    },
    { immediate: true }
  );

  const isResultFiltered = computed(() =>
    displayGrouped.value
      ? grouping.resultFiltered.value
      : windowController.resultFiltered.value
  );
  const isCountLoaded = computed(() => displayGrouped.value || windowController.countLoaded.value);

  function isVisibleRangeLoaded(): boolean {
    const { visibleFirst, visibleLast } = viewportScroll.rowWindow.value;
    return displayGrouped.value
      ? grouping.isRangeLoaded(visibleFirst, visibleLast, columnLayout.visibleColumnIds.value)
      : windowController.isRangeLoaded(
          visibleFirst,
          visibleLast,
          columnLayout.visibleColumnIds.value
        );
  }

  return {
    viewportRef,
    scrollLeft,
    columnWidthPreviewRef,
    sourceRef,
    containerIdRef,
    filterRef,
    sortsRef,
    windowRevision,
    groupColumnIdRef,
    groupDateUnitRef,
    viewIdRef,
    displayGrouped,
    columnLayout,
    optimisticMove,
    windowController,
    grouping,
    effectiveRowCount,
    effectiveRevision,
    getRowAtFlatIndex,
    pendingRemovedColumnIds,
    applyConfirmedWriteUnified,
    refreshActiveRows,
    viewportScroll,
    renderedRows,
    requestCurrentWindow,
    totalRecordCount,
    isCountLoaded,
    isResultFiltered,
    isVisibleRangeLoaded,
  };
}

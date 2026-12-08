import { useVirtualizer, type VirtualItem } from '@tanstack/vue-virtual';
import { computed, watch, type Ref, type ShallowRef } from 'vue';
import type {
  GridCellEditorRegistration,
  GridCellEditorRegistry,
} from '../definitions/cellEditorRegistry';
import {
  BASE_GRID_DEFAULT_COLUMN_WIDTH,
  type BaseGridColumn,
  type BaseGridTableSource,
} from '../definitions/gridTypes';
import { BASE_GRID_TASK_ACTION_COLUMN_WIDTH } from '../definitions/taskTypes';
import { resolveCellEditorRegistration } from '../functions/cellEditors';
import {
  BASE_GRID_ACTION_COLUMN_WIDTH,
  DEFAULT_COLUMN_OVERSCAN,
  collectProjectedColumnIds,
  collectVisibleColumnIds,
  computeHorizontalScrollMetrics,
  splitGridColumns,
  type HorizontalScrollMetrics,
} from '../functions/columnLayout';

export interface VirtualColumnEntry {
  readonly virtual: VirtualItem;
  readonly column: BaseGridColumn;
  readonly registration: GridCellEditorRegistration;
  readonly columnIndex: number;
  readonly offsetInTrack: number;
  readonly readonly: boolean;
}

export interface GridColumnLayoutOptions {
  readonly table: Ref<BaseGridTableSource>;
  readonly columns: Ref<readonly BaseGridColumn[] | undefined>;
  readonly editorRegistry: Ref<GridCellEditorRegistry>;
  readonly viewportRef: ShallowRef<HTMLDivElement | null>;
  readonly viewportWidth: ShallowRef<number>;
  readonly scrollLeft: ShallowRef<number>;
  readonly columnWidthPreview?: Ref<{ readonly columnId: string; readonly width: number } | null>;
}

/**
 * 编排列目录解析、列类型登记映射、左右冻结分割、水平虚拟化与列投影集合。
 */
export function useGridColumnLayout(options: GridColumnLayoutOptions) {
  const resolvedColumns = computed<readonly BaseGridColumn[]>(() => {
    const provided = options.columns.value;
    const base: readonly BaseGridColumn[] =
      provided && provided.length > 0
        ? provided
        : options.table.value.columnIds.map((id, index) => ({
            id,
            label: id,
            type: index > 0 && index % 2 === 1 ? 'number' : 'text',
            width: BASE_GRID_DEFAULT_COLUMN_WIDTH,
          }));
    const preview = options.columnWidthPreview?.value;
    if (!preview) return base;
    return base.map(col => (col.id === preview.columnId ? { ...col, width: preview.width } : col));
  });

  const columnRegistrations = computed<ReadonlyMap<string, GridCellEditorRegistration>>(() => {
    const map = new Map<string, GridCellEditorRegistration>();
    for (const column of resolvedColumns.value) {
      map.set(column.id, resolveCellEditorRegistration(options.editorRegistry.value, column.type));
    }
    return map;
  });

  const columnIndexById = computed<ReadonlyMap<string, number>>(() => {
    const map = new Map<string, number>();
    resolvedColumns.value.forEach((column, index) => {
      map.set(column.id, index);
    });
    return map;
  });

  const columnById = computed<ReadonlyMap<string, BaseGridColumn>>(() => {
    const map = new Map<string, BaseGridColumn>();
    for (const column of resolvedColumns.value) {
      map.set(column.id, column);
    }
    return map;
  });

  const allColumnIds = computed<readonly string[]>(() => resolvedColumns.value.map(col => col.id));

  const columnSplit = computed(() => {
    const hasTaskPort = Boolean(options.table.value.tasks);
    return splitGridColumns(
      resolvedColumns.value,
      BASE_GRID_ACTION_COLUMN_WIDTH,
      hasTaskPort ? BASE_GRID_TASK_ACTION_COLUMN_WIDTH : 0,
      false
    );
  });

  const columnVirtualizer = useVirtualizer(
    computed(() => ({
      horizontal: true,
      count: columnSplit.value.scrollableColumns.length,
      getScrollElement: () => options.viewportRef.value,
      estimateSize: (index: number) =>
        columnSplit.value.scrollableColumns[index]?.width ?? BASE_GRID_DEFAULT_COLUMN_WIDTH,
      overscan: DEFAULT_COLUMN_OVERSCAN,
      paddingStart: columnSplit.value.frozenLeftWidth,
      paddingEnd: columnSplit.value.actionColumnWidth,
    }))
  );

  function getColumnRegistration(column: BaseGridColumn): GridCellEditorRegistration {
    return (
      columnRegistrations.value.get(column.id) ??
      resolveCellEditorRegistration(options.editorRegistry.value, column.type)
    );
  }

  const frozenLeftRegistration = computed<GridCellEditorRegistration | null>(() => {
    const column = columnSplit.value.frozenLeftColumn;
    if (!column) return null;
    return getColumnRegistration(column);
  });

  const virtualColumns = computed<readonly VirtualColumnEntry[]>(() => {
    const split = columnSplit.value;
    return columnVirtualizer.value.getVirtualItems().map(item => {
      const column = split.scrollableColumns[item.index];
      const registration = getColumnRegistration(column);
      return {
        virtual: item,
        column,
        registration,
        columnIndex: item.index + 1,
        offsetInTrack: item.start - split.frozenLeftWidth,
        readonly: !registration.editable || Boolean(column.readonly),
      };
    });
  });

  // 列宽拖动、列拖序或隐藏列会改变每列的宽度和起始偏移，必须通知水平虚拟器立即重测。
  const columnLayoutSignature = computed(() =>
    resolvedColumns.value.map(col => `${col.id}:${col.width}`).join('|')
  );
  watch(columnLayoutSignature, () => {
    columnVirtualizer.value.measure();
  });

  const horizontalMetrics = computed<HorizontalScrollMetrics>(() =>
    computeHorizontalScrollMetrics({
      frozenLeftWidth: columnSplit.value.frozenLeftWidth,
      scrollableTotalWidth: columnSplit.value.scrollableTotalWidth,
      actionColumnWidth: columnSplit.value.actionColumnWidth,
      viewportWidth: options.viewportWidth.value,
      scrollLeft: options.scrollLeft.value,
      isActionColumnSticky: columnSplit.value.isActionColumnSticky,
    })
  );

  const projectedColumnIds = computed<readonly string[]>(() => {
    const split = columnSplit.value;
    const virtualIndices = virtualColumns.value.map(entry => entry.virtual.index);
    if (virtualIndices.length === 0 && split.scrollableColumns.length > 0) {
      const fallbackCount = Math.min(split.scrollableColumns.length, 10);
      return collectProjectedColumnIds(
        split.frozenLeftColumn,
        split.scrollableColumns,
        Array.from({ length: fallbackCount }, (_, index) => index)
      );
    }
    return collectProjectedColumnIds(split.frozenLeftColumn, split.scrollableColumns, virtualIndices);
  });

  const projectedColumnSignature = computed(() => projectedColumnIds.value.join('\u0000'));

  const visibleColumnIds = computed<readonly string[]>(() =>
    collectVisibleColumnIds(
      columnSplit.value.frozenLeftColumn,
      columnSplit.value.scrollableColumns,
      columnSplit.value.frozenLeftWidth,
      columnSplit.value.isActionColumnSticky ? columnSplit.value.actionColumnWidth : 0,
      options.viewportWidth.value,
      options.scrollLeft.value
    )
  );

  function measureColumns(): void {
    columnVirtualizer.value.measure();
  }

  return {
    resolvedColumns,
    columnIndexById,
    columnById,
    allColumnIds,
    columnSplit,
    frozenLeftRegistration,
    virtualColumns,
    horizontalMetrics,
    projectedColumnIds,
    projectedColumnSignature,
    visibleColumnIds,
    measureColumns,
  };
}

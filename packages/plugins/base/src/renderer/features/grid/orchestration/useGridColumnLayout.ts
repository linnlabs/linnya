import { useVirtualizer, type VirtualItem } from '@tanstack/vue-virtual';
import { computed, watch, type Ref, type ShallowRef } from 'vue';
import type {
  GridCellEditorRegistration,
  GridCellEditorRegistry,
} from '../definitions/cellEditorRegistry';
import type { BaseGridColumn, BaseGridTableSource } from '../definitions/gridTypes';
import { BASE_GRID_TASK_ACTION_COLUMN_WIDTH } from '../definitions/taskTypes';
import { resolveCellEditorRegistration } from '../functions/cellEditors';
import { BASE_GRID_DEFAULT_COLUMN_WIDTH } from '../functions/defaultColumnWidth';
import {
  BASE_GRID_ACTION_COLUMN_WIDTH,
  DEFAULT_COLUMN_OVERSCAN,
  collectProjectedColumnIds,
  collectVisibleColumnIds,
  computeHorizontalScrollMetrics,
  resolveRowNumberColumnWidth,
  splitGridColumns,
  type HorizontalScrollMetrics,
} from '../functions/columnLayout';

export interface FrozenColumnEntry {
  readonly column: BaseGridColumn;
  readonly registration: GridCellEditorRegistration;
  readonly columnIndex: number;
  readonly stickyLeft: number;
  readonly isTitleColumn: boolean;
  readonly isLastFrozen: boolean;
  readonly readonly: boolean;
}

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
  readonly showAddColumn?: Ref<boolean>;
  readonly frozenColumnCount?: Ref<number | undefined>;
  /** 当前视图最大行号（视图内记录总数），决定行号固定格是否需要随位数加宽。 */
  readonly maxRowNumber: Readonly<Ref<number>>;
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
    const addColumnWidth =
      (options.showAddColumn?.value ?? Boolean(options.table.value.source.columnOperations))
        ? BASE_GRID_ACTION_COLUMN_WIDTH
        : 0;
    return splitGridColumns(
      resolvedColumns.value,
      addColumnWidth,
      hasTaskPort ? BASE_GRID_TASK_ACTION_COLUMN_WIDTH : 0,
      false,
      resolveRowNumberColumnWidth(options.maxRowNumber.value),
      options.frozenColumnCount?.value,
      options.viewportWidth.value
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
      paddingStart: columnSplit.value.pinnedLeftWidth,
      paddingEnd: columnSplit.value.actionColumnWidth,
    }))
  );

  function getColumnRegistration(column: BaseGridColumn): GridCellEditorRegistration {
    return (
      columnRegistrations.value.get(column.id) ??
      resolveCellEditorRegistration(options.editorRegistry.value, column.type)
    );
  }

  const frozenLeftEntries = computed<readonly FrozenColumnEntry[]>(() => {
    const split = columnSplit.value;
    const count = split.frozenLeftColumns.length;
    return split.frozenLeftColumns.map((column, index) => {
      const registration = getColumnRegistration(column);
      return {
        column,
        registration,
        columnIndex: index,
        stickyLeft: split.frozenLeftOffsets[index] ?? split.rowNumberColumnWidth,
        isTitleColumn: index === 0,
        isLastFrozen: index === count - 1,
        readonly: !registration.editable || Boolean(column.readonly),
      };
    });
  });

  const frozenLeftRegistration = computed<GridCellEditorRegistration | null>(
    () => frozenLeftEntries.value[0]?.registration ?? null
  );

  const virtualColumns = computed<readonly VirtualColumnEntry[]>(() => {
    const split = columnSplit.value;
    const frozenCount = split.frozenLeftColumns.length;
    const entries: VirtualColumnEntry[] = [];
    for (const item of columnVirtualizer.value.getVirtualItems()) {
      // 列隐藏或删列使 scrollableColumns 立即缩短时，水平虚拟器在下一拍才同步新 count，
      // 必须跳过越界的旧虚拟索引，避免同步读取 projectedColumnIds / 渲染阶段抛出异常。
      const column = split.scrollableColumns[item.index];
      if (!column) continue;
      const registration = getColumnRegistration(column);
      entries.push({
        virtual: item,
        column,
        registration,
        columnIndex: item.index + frozenCount,
        offsetInTrack: item.start - split.pinnedLeftWidth,
        readonly: !registration.editable || Boolean(column.readonly),
      });
    }
    return entries;
  });

  // 列宽拖动、列拖序、隐藏列、冻结列数或行号位数变化会改变每列的宽度和起始偏移，必须通知水平虚拟器立即重测。
  const columnLayoutSignature = computed(
    () =>
      `${columnSplit.value.rowNumberColumnWidth}#${columnSplit.value.frozenLeftColumns.length}#` +
      resolvedColumns.value.map(col => `${col.id}:${col.width}`).join('|')
  );
  watch(columnLayoutSignature, () => {
    columnVirtualizer.value.measure();
  });

  const horizontalMetrics = computed<HorizontalScrollMetrics>(() =>
    computeHorizontalScrollMetrics({
      frozenLeftWidth: columnSplit.value.pinnedLeftWidth,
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
        split.frozenLeftColumns,
        split.scrollableColumns,
        Array.from({ length: fallbackCount }, (_, index) => index)
      );
    }
    return collectProjectedColumnIds(split.frozenLeftColumns, split.scrollableColumns, virtualIndices);
  });

  const projectedColumnSignature = computed(() => projectedColumnIds.value.join('\u0000'));

  const visibleColumnIds = computed<readonly string[]>(() =>
    collectVisibleColumnIds(
      columnSplit.value.frozenLeftColumns,
      columnSplit.value.scrollableColumns,
      columnSplit.value.pinnedLeftWidth,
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
    frozenLeftEntries,
    frozenLeftRegistration,
    virtualColumns,
    horizontalMetrics,
    projectedColumnIds,
    projectedColumnSignature,
    visibleColumnIds,
    measureColumns,
  };
}

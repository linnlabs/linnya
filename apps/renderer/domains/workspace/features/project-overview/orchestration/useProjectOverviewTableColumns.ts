import { computed } from 'vue';
import type { ProjectOverviewSortKey } from '../definitions/projectOverview';
import {
  DEFAULT_PROJECT_OVERVIEW_LAYOUT,
  clampColumnWidth,
  clampNameWidth,
  projectOverviewTracksWidth,
} from '../functions/projectOverviewLayout';
import { useProjectOverviewLayoutStore } from '../store/projectOverviewLayoutStore';
import { useProjectOverviewColumnResize } from './useProjectOverviewColumnResize';

/**
 * 文件页表格的列：名称固定在最前，其余按本机列配置。拖动列宽时先改草稿，松手再写回配置；
 * 双击手柄恢复这一列的默认宽度。列轨道宽度通过样式变量交给表头和每一行共用。
 */
export function useProjectOverviewTableColumns() {
  const layoutStore = useProjectOverviewLayoutStore();
  const columnResize = useProjectOverviewColumnResize<ProjectOverviewSortKey>({
    width: id => (id === 'name' ? layoutStore.layout.nameWidth : layoutStore.layout.columns.find(item => item.id === id)?.width),
    clamp: (id, width) => (id === 'name' ? clampNameWidth(width) : clampColumnWidth(width)),
    commit: (id, width) => {
      if (id === 'name') layoutStore.resizeName(width);
      else layoutStore.resizeColumn(id, width);
    },
  });
  const draftWidths = columnResize.draftWidths;
  const nameWidth = computed(() => draftWidths.value.name ?? layoutStore.layout.nameWidth);
  const visibleColumns = computed(() => layoutStore.layout.columns
    .filter(column => column.visible)
    .map(column => ({ ...column, width: draftWidths.value[column.id] ?? column.width })));
  const headerColumns = computed<{ readonly id: ProjectOverviewSortKey }[]>(() => [
    { id: 'name' },
    ...visibleColumns.value.map(column => ({ id: column.id })),
  ]);
  const tableStyle = computed(() => {
    const widths = [nameWidth.value, ...visibleColumns.value.map(column => column.width)];
    const contentWidth = projectOverviewTracksWidth(widths);
    return {
      '--project-overview-columns': widths.map(width => `${width}px`).join(' '),
      '--project-overview-table-min-width': `${contentWidth}px`,
    };
  });

  function resetColumnWidth(id: ProjectOverviewSortKey): void {
    if (id === 'name') {
      layoutStore.resizeName(DEFAULT_PROJECT_OVERVIEW_LAYOUT.nameWidth);
      return;
    }
    const width = DEFAULT_PROJECT_OVERVIEW_LAYOUT.columns.find(column => column.id === id)?.width;
    if (width !== undefined) layoutStore.resizeColumn(id, width);
  }

  return {
    visibleColumns,
    headerColumns,
    tableStyle,
    startResize: columnResize.start,
    resetColumnWidth,
    hideColumn: layoutStore.hideColumn,
  };
}

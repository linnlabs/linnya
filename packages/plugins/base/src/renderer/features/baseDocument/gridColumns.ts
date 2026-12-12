import type { BaseColumn, BaseLayout } from '../../../shared/features/baseDocument/layout';
import type { BaseView } from '../../../shared/definitions/view';
import { BASE_GRID_DEFAULT_COLUMN_WIDTH } from '../grid';

/** 隐藏列仍可在列菜单恢复，但不会进入窗口的单元格投影。 */
export function gridColumns(layout: BaseLayout, visible: readonly BaseColumn[], view?: BaseView) {
  const widths = new Map(view?.visibleColumns.map(c => [c.columnId, c.width]));
  const ids = new Set(visible.map(c => c.columnId));
  const project = (col: BaseColumn) => ({
    id: col.columnId,
    label: col.label ?? col.columnId,
    type: col.type,
    width: widths.get(col.columnId) ?? BASE_GRID_DEFAULT_COLUMN_WIDTH,
    tagId: col.tagId,
    targetTagId: col.targetTagId,
    settings: col.settings,
    decimalPlaces: col.settings?.decimalPlaces,
    choiceDisplay: col.choiceDisplay,
    options: col.options,
    generation: col.generation,
    multiline: col.settings?.multiline,
  });
  return {
    columns: visible.map(project),
    hiddenColumns: layout.columns.filter(c => !ids.has(c.columnId)).map(project),
  };
}

import type { BaseColumn, BaseLayout } from '../../../shared/features/baseDocument/layout';
import type { BaseView } from '../../../shared/definitions/view';
import { gridColumnOf } from '../grid';

/** 隐藏列仍可在列菜单恢复，但不会进入窗口的单元格投影。宽度取可见列，以及隐藏前记下的槽位。 */
export function gridColumns(layout: BaseLayout, visible: readonly BaseColumn[], view?: BaseView) {
  const widths = new Map<string, number | undefined>([
    ...(view?.columnSlots ?? []).map(c => [c.columnId, c.width] as const),
    ...(view?.visibleColumns ?? []).map(c => [c.columnId, c.width] as const),
  ]);
  const ids = new Set(visible.map(c => c.columnId));
  const project = (col: BaseColumn) => gridColumnOf(col, widths.get(col.columnId));
  return {
    columns: visible.map(project),
    hiddenColumns: layout.columns.filter(c => !ids.has(c.columnId)).map(project),
  };
}

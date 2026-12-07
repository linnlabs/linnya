import type {BaseRecordAccess} from '../../adapters/baseHost';
import type {BaseColumn, BaseLayout} from './layout';

export function columnContext(access: BaseRecordAccess, col: BaseColumn) {
  if (col.type === 'select' || col.type === 'multi_select' || col.type === 'status') {
    if (!access.optionsFor) throw new Error('当前宿主未提供共享字段选项。');
    return { columnId: col.columnId, options: access.optionsFor(col.columnId) };
  }
  return { columnId: col.columnId, options: [] };
}
export function viewProjection(layout: BaseLayout, viewId?: string) {
  const view = viewId === undefined ? layout.views[0] : layout.views.find(v => v.id === viewId);
  if (viewId !== undefined && !view) throw new Error('找不到目标视图。');
  const columns = view
    ? view.visibleColumns.map(({ columnId }) => requireColumn(layout, columnId))
    : layout.columns;
  return { view, columns };
}
export function requireColumn(layout: BaseLayout, id: string) {
  const col = layout.columns.find(c => c.columnId === id);
  if (!col) throw new Error(`此表没有绑定字段 ${id}。`);
  return col;
}

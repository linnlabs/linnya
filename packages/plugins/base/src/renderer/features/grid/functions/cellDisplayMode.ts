import type { GridCellEditorRegistration } from '../definitions/cellEditorRegistry';
import type { BaseGridColumn } from '../definitions/gridTypes';

/** 百分比列的显示方式选了进度条。 */
export function showsPercentBar(column: Pick<BaseGridColumn, 'type' | 'settings'>): boolean {
  return column.type === 'percent' && column.settings?.percentDisplay === 'bar';
}

/**
 * 格子要不要用完整的显示组件。文字和数字类默认走纯文字快路径（大表滚动时省组件开销），
 * 但同一种登记也可能因列的显示设置要画图形（百分比的进度条），所以要连列一起看。
 */
export function usesRichCellDisplay(
  registration: Pick<GridCellEditorRegistration, 'displayKind'>,
  column: Pick<BaseGridColumn, 'type' | 'settings'>
): boolean {
  const kind = registration.displayKind;
  return (kind !== undefined && kind !== 'text' && kind !== 'number') || showsPercentBar(column);
}

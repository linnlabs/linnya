import type { BaseRecordAccess } from '../../adapters/baseHost';
import type { BaseColumn } from './layout';

export function columnContext(access: BaseRecordAccess, col: BaseColumn) {
  if (col.type === 'select' || col.type === 'multi_select' || col.type === 'status') {
    if (col.options)
      return {
        columnId: col.columnId,
        label: col.label,
        options: col.options.map(o => ({ id: o.id, label: o.name })),
      };
    if (!access.optionsFor) throw new Error('当前宿主未提供共享字段选项。');
    return { columnId: col.columnId, label: col.label, options: access.optionsFor(col.columnId) };
  }
  return { columnId: col.columnId, label: col.label, options: [], settings: col.settings };
}
export {
  viewProjection,
  requireColumn,
} from '../../../shared/features/baseDocument/viewProjection';

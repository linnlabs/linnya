import type { BaseColumnContext } from '../../../shared/definitions/columnTypes';
import type { BaseRecordAccess } from '../../adapters/baseHost';
import type { BaseColumn } from './layout';

/** 写入校验只要选项和格式；显示文字还要能把 Agent 的 ID 换成名字。 */
export function columnContext(
  access: Pick<BaseRecordAccess, 'optionsFor'> & Partial<Pick<BaseRecordAccess, 'agentName'>>,
  col: BaseColumn
): BaseColumnContext {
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
  return {
    columnId: col.columnId,
    label: col.label,
    options: [],
    settings: col.settings,
    agentName: access.agentName,
  };
}
export {
  viewProjection,
  requireColumn,
} from '../../../shared/features/baseDocument/viewProjection';

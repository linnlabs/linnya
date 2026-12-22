import { isSystemColumn, type BaseColumnTypeId } from '@plugin/base/shared';
import type { GridMessageKey } from '../definitions/gridMessages';

/**
 * 修改时间和修改人随同一行别的格子一起变。写格的回执只带回被写的那一格，
 * 所以显示着这两种列时，本端确认过的写入也要重读行，不能只补写过的格子。
 */
export function hasEditStampColumn(columns: readonly { readonly type: BaseColumnTypeId }[]): boolean {
  return columns.some(({ type }) => type === 'modified_time' || type === 'modified_by');
}

/** 新建和编辑系统列时说明值从哪来；自动编号的说明和它的前缀、位数设置放在一起。 */
export function systemColumnHintKey(type: BaseColumnTypeId): GridMessageKey | null {
  return isSystemColumn(type) && type !== 'autonumber' ? `base.grid.column.system.${type}Hint` : null;
}

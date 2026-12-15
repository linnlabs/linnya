import type { BaseRelationTargetChoice } from '@plugin/base/shared';
import { formatColumnMenuMessage } from '../definitions/columnMenuMessages';
import type { GridRelationTargetState } from '../definitions/columnMenuTypes';
import type { GridTranslateFn } from '../definitions/gridMessages';
import type { BaseGridColumn, BaseGridRelationTargetTable } from '../definitions/gridTypes';

/**
 * 关联列“关联到”在读目标表之前的状态：不是关联列返回 null；不限目标的列没有目标标签，
 * 直接是“任意表”，不用读；其余要读，先是 loading。
 */
export function pendingRelationTarget(
  column: Pick<BaseGridColumn, 'type' | 'targetTagId'>
): GridRelationTargetState | null {
  if (column.type !== 'relation') return null;
  return column.targetTagId ? { kind: 'loading' } : { kind: 'any' };
}

/**
 * 读到目标表后的状态。后端只列没删的表，有目标标签却一张都没有，就是那张表已删除。
 * 一个目标标签只属于一张表；旧表按列标签认，可能有几张，取第一张，点开也是它。
 */
export function loadedRelationTarget(
  tables: readonly BaseGridRelationTargetTable[]
): GridRelationTargetState {
  const [table] = tables;
  return table ? { kind: 'table', table } : { kind: 'deleted' };
}

const RELATION_TARGET_NOTE_KEYS = {
  any: 'base.grid.column.menu.relationAnyTarget',
  deleted: 'base.grid.column.menu.relationTargetDeleted',
  loading: 'base.grid.column.menu.relationTargetLoading',
} as const;

/** “关联到：任务表 / 任意表 / 目标已删除”，列头菜单和编辑列对话框共用。 */
export function relationTargetLabel(state: GridRelationTargetState, translate: GridTranslateFn): string {
  return state.kind === 'table'
    ? formatColumnMenuMessage(translate, 'base.grid.column.menu.relationTarget', { table: state.table.name })
    : formatColumnMenuMessage(translate, RELATION_TARGET_NOTE_KEYS[state.kind]);
}

/** 关系列目标选择器里“不限目标”的取值；表的节点 ID 不会是这个字面量。 */
export const RELATION_ANY_TARGET = 'project:any';

/** 选择器的取值换成列请求里的目标：选了表带 targetTableId，不限目标带 anyTarget，没选（空串）不带。 */
export function relationTargetRequest(choice: string): BaseRelationTargetChoice {
  if (choice === RELATION_ANY_TARGET) return { anyTarget: true };
  return choice ? { targetTableId: choice } : {};
}

import type { BaseColumn, BaseLayout } from '../baseDocument/layout';
import { toTaskOptions } from '../tasks/taskOptions';

export type BaseAgentLockReason = 'setting' | 'acceptance';

/** 验收列自带写入限制，不覆盖用户原先为普通列设置的权限。 */
export function agentLockReason(column: BaseColumn): BaseAgentLockReason | null {
  if (column.taskRole === 'acceptance') return 'acceptance';
  return column.agentEditable === false ? 'setting' : null;
}

export function agentLockedColumns(layout: Pick<BaseLayout, 'columns'>) {
  return layout.columns.flatMap(column => {
    const reason = agentLockReason(column);
    return reason ? [{ column, reason }] : [];
  });
}

export function unclaimableOptionIds(status: BaseColumn): ReadonlySet<string> {
  return new Set(
    toTaskOptions(status.options ?? [], status.unclaimableOptionIds)
      .filter(option => option.category === 'triage')
      .map(option => option.id)
  );
}

export function describeAgentRules(layout: BaseLayout) {
  return {
    agentLockedColumns: agentLockedColumns(layout).map(({ column, reason }) => ({
      columnId: column.columnId,
      label: column.label ?? column.columnId,
      reason,
    })),
  };
}

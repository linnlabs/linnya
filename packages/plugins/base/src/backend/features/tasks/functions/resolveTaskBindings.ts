import type { BaseGridTaskHandler } from '../../../../shared/definitions/tasks';
import type { BaseColumnRole } from '../../../../shared/definitions/taskColumns';
import { titleField } from '../../rowWindow/relationTitles';
import type { BaseColumn } from '../../baseDocument/layout';
export class TaskFailure extends Error {
  constructor(
    readonly code: string,
    message: string,
    /** 违反规则的那一列；成批写入和 CSV 预检据此指出是哪一列。 */
    readonly fieldId?: string,
    readonly claim?: BaseGridTaskHandler
  ) {
    super(message);
  }
}
export interface TaskBindings {
  titleId: string | undefined;
  status: BaseColumn;
  roles: Partial<Record<BaseColumnRole, BaseColumn>>;
}
/** 只看当前活动布局。共享同一字段的两张表可以赋予它不同用途。 */
export function taskBindings({ columns }: { columns: readonly BaseColumn[] }): TaskBindings | null {
  const roles: TaskBindings['roles'] = {};
  for (const col of columns) if (col.taskRole) roles[col.taskRole] = col;
  if (!roles.status) return null;
  return { titleId: titleField(columns), status: roles.status, roles };
}

import {
  BASE_COLUMN_ROLES,
  type BaseColumnRole,
} from '../../../../shared/definitions/columnOperations';
import { titleField } from '../../rowWindow/relationTitles';
import type { BaseColumn } from '../../baseDocument/layout';
export class TaskFailure extends Error {
  constructor(
    readonly code: string,
    message: string,
    /** 违反规则的那一列；成批写入和 CSV 预检据此指出是哪一列。 */
    readonly fieldId?: string
  ) {
    super(message);
  }
}
const types: Record<BaseColumnRole, readonly BaseColumn['type'][]> = {
  status: ['status', 'select'],
  assignee: ['assignee'],
  due: ['date'],
  priority: ['select'],
  inputs: ['relation'],
  outputs: ['relation'],
  prerequisites: ['relation'],
  instructions: ['text'],
};
export interface TaskBindings {
  titleId: string | undefined;
  status: BaseColumn;
  roles: Partial<Record<BaseColumnRole, BaseColumn>>;
}
export function resolveTaskBindings(
  assigned: Readonly<Record<string, string>>,
  columns: readonly BaseColumn[]
): TaskBindings | null {
  if (!assigned.status) return null;
  const roles: TaskBindings['roles'] = {};
  for (const role of BASE_COLUMN_ROLES) {
    const id = assigned[role];
    if (!id) continue;
    const col = columns.find(c => c.columnId === id);
    if (!col || !types[role].includes(col.type))
      throw new TaskFailure(
        'invalid_task_roles',
        `角色 ${role} 需要本表的 ${types[role].join('/')} 列。`
      );
    roles[role] = col;
  }
  if (!roles.status) return null;
  return { titleId: titleField(columns), status: roles.status, roles };
}

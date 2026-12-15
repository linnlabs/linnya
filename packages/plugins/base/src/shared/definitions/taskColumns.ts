import type { SemanticSelectOption } from '@app/schemas/semantic-field-values';
import type { BaseColumnTypeId } from './columnTypes';

/** 任务类型是新建、改型的输入。布局仍用原来的显示类型，任务用途只属于本表。 */
export const TASK_COLUMN_TYPES = {
  task_status: { taskRole: 'status', type: 'status', name: '任务状态' },
  task_assignee: { taskRole: 'assignee', type: 'assignee', name: '负责人' },
  task_priority: { taskRole: 'priority', type: 'select', name: '优先级' },
  task_due: { taskRole: 'due', type: 'date', name: '截止日期' },
  task_brief: { taskRole: 'instructions', type: 'text', name: '任务说明' },
  task_inputs: { taskRole: 'inputs', type: 'relation', name: '依据' },
  task_outputs: { taskRole: 'outputs', type: 'relation', name: '产出' },
  task_prerequisites: { taskRole: 'prerequisites', type: 'relation', name: '前置任务' },
  task_acceptance: { taskRole: 'acceptance', type: 'select', name: '验收' },
} as const satisfies Record<string, { taskRole: string; type: BaseColumnTypeId; name: string }>;
export type BaseTaskColumnType = keyof typeof TASK_COLUMN_TYPES;
export type BaseColumnRole = (typeof TASK_COLUMN_TYPES)[BaseTaskColumnType]['taskRole'];
export const TASK_COLUMNS = Object.values(TASK_COLUMN_TYPES);
export type BaseColumnOptionInput = Omit<SemanticSelectOption, 'id' | 'category'> & {
  readonly id?: string;
  readonly category?: SemanticSelectOption['category'] | 'triage';
};
export const TASK_COLUMN_OPTIONS: Partial<
  Record<BaseColumnRole, readonly BaseColumnOptionInput[]>
> = {
  status: [
    { name: '待分诊', category: 'triage', color: 'gray' },
    { name: '待办', category: 'todo', color: 'blue' },
    { name: '进行中', category: 'doing', color: 'orange' },
    { name: '待审核', category: 'review', color: 'purple' },
    { name: '已完成', category: 'done', color: 'green' },
    { name: '已取消', category: 'canceled', color: 'red' },
  ],
  priority: [
    { name: '紧急', color: 'red' },
    { name: '高', color: 'orange' },
    { name: '普通', color: 'blue' },
    { name: '低', color: 'gray' },
  ],
  acceptance: [
    { name: '通过', color: 'green' },
    { name: '未通过', color: 'red' },
  ],
};

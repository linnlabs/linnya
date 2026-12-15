/**
 * 任务列的类型名、说明与提示。类型说明和界面文字以多维表格用词表为准；
 * 默认列名和默认选项名也从这里取，英文界面建出的列与选项用英文名。
 */
export const TASK_COLUMN_MESSAGES_ZH = {
  'base.grid.taskColumn.group': '任务',
  'base.grid.taskColumn.type.task_status': '任务状态',
  'base.grid.taskColumn.type.task_assignee': '负责人',
  'base.grid.taskColumn.type.task_priority': '优先级',
  'base.grid.taskColumn.type.task_due': '截止日期',
  'base.grid.taskColumn.type.task_brief': '任务说明',
  'base.grid.taskColumn.type.task_inputs': '依据',
  'base.grid.taskColumn.type.task_outputs': '产出',
  'base.grid.taskColumn.type.task_prerequisites': '前置任务',
  'base.grid.taskColumn.type.task_acceptance': '验收',
  'base.grid.taskColumn.desc.task_status': 'Agent 据此领取和交付本表的任务。',
  'base.grid.taskColumn.desc.task_assignee': '承担任务的用户或 Agent。',
  'base.grid.taskColumn.desc.task_priority': '按选项顺序决定任务的领取先后。',
  'base.grid.taskColumn.desc.task_due': '优先级相同时，较早到期的任务优先领取。',
  'base.grid.taskColumn.desc.task_brief': '任务的目标和要求，Agent 领取后首先读取。',
  'base.grid.taskColumn.desc.task_inputs': '执行任务时需要参考的文档或记录。',
  'base.grid.taskColumn.desc.task_outputs': '任务交付的文档或记录。',
  'base.grid.taskColumn.desc.task_prerequisites': '须先完成的任务。全部完成后，当前任务才能领取。',
  'base.grid.taskColumn.desc.task_acceptance': '审核通过或退回时自动记录结论，Agent 不可编辑。',
  'base.grid.taskColumn.added': '已添加：{column}',
  'base.grid.taskColumn.createOnly': '仅可在新建列时选择',
  'base.grid.taskColumn.companionsLabel': '同时添加',
  'base.grid.taskColumn.existingRecords': '已有记录的任务状态为空，设为“待办”后 Agent 才能领取。',
  'base.grid.taskColumn.statusDefaults':
    '默认选项：待分诊、待办、进行中、待审核、已完成、已取消。创建后可在列设置中修改。',
  'base.grid.taskColumn.createCount': '创建 {count} 列',
  'base.grid.taskColumn.triage': '待分诊',
  'base.grid.taskColumn.triageHint': 'Agent 不领取',
  'base.grid.taskColumn.convertKeeps': '更改为“{type}”后，已有内容保持不变。',
  'base.grid.taskColumn.noStatus': '本表尚无“任务状态”列。添加该列后，Agent 才能领取任务。',
  'base.grid.taskColumn.headerTip': '任务列 · {type}：{description}',
  'base.grid.taskColumn.acceptanceHint': '审核通过时记录“通过”，退回时记录“未通过”，重新交付后清空。',
  'base.grid.taskColumn.acceptanceOptionsHint': '选项的名称和颜色可以修改，不支持增加或删除选项。',
  'base.grid.taskColumn.claimed': '有 {count} 条任务正在被领取，结束领取后才能更改或删除此列。',
  'base.grid.taskColumn.missingTodo':
    '任务状态列至少需要一个待办类别的选项。请先将此列更改为“状态”类型，并为选项设置类别，再更改为“任务状态”。',
  'base.grid.taskColumn.stranded': '有 {doing} 条进行中的任务无人领取，{review} 条待审核的任务无交付记录。',
  'base.grid.taskColumn.undoSkipped': '本表已有同类任务列，已恢复为普通列。',
  'base.grid.taskColumn.option.triage': '待分诊',
  'base.grid.taskColumn.option.todo': '待办',
  'base.grid.taskColumn.option.doing': '进行中',
  'base.grid.taskColumn.option.review': '待审核',
  'base.grid.taskColumn.option.done': '已完成',
  'base.grid.taskColumn.option.canceled': '已取消',
  'base.grid.taskColumn.option.urgent': '紧急',
  'base.grid.taskColumn.option.high': '高',
  'base.grid.taskColumn.option.normal': '普通',
  'base.grid.taskColumn.option.low': '低',
} as const;

export const TASK_COLUMN_MESSAGES_EN: Readonly<Record<keyof typeof TASK_COLUMN_MESSAGES_ZH, string>> = {
  'base.grid.taskColumn.group': 'Tasks',
  'base.grid.taskColumn.type.task_status': 'Task status',
  'base.grid.taskColumn.type.task_assignee': 'Assignee',
  'base.grid.taskColumn.type.task_priority': 'Priority',
  'base.grid.taskColumn.type.task_due': 'Due date',
  'base.grid.taskColumn.type.task_brief': 'Task brief',
  'base.grid.taskColumn.type.task_inputs': 'Inputs',
  'base.grid.taskColumn.type.task_outputs': 'Outputs',
  'base.grid.taskColumn.type.task_prerequisites': 'Prerequisites',
  'base.grid.taskColumn.type.task_acceptance': 'Acceptance',
  'base.grid.taskColumn.desc.task_status': 'Agents use it to claim and deliver the tasks in this table.',
  'base.grid.taskColumn.desc.task_assignee': 'The user or agent who carries out the task.',
  'base.grid.taskColumn.desc.task_priority': 'Option order decides which tasks are claimed first.',
  'base.grid.taskColumn.desc.task_due': 'Among tasks of the same priority, earlier due dates are claimed first.',
  'base.grid.taskColumn.desc.task_brief': 'The goal and requirements of the task. Agents read it first after claiming.',
  'base.grid.taskColumn.desc.task_inputs': 'Documents or records to consult while doing the task.',
  'base.grid.taskColumn.desc.task_outputs': 'Documents or records the task delivers.',
  'base.grid.taskColumn.desc.task_prerequisites':
    'Tasks that must be completed first. This task can be claimed once all of them are done.',
  'base.grid.taskColumn.desc.task_acceptance':
    'Records the result when a review approves or returns the task. Agents cannot edit it.',
  'base.grid.taskColumn.added': 'Added: {column}',
  'base.grid.taskColumn.createOnly': 'Available only when adding a column',
  'base.grid.taskColumn.companionsLabel': 'Also add',
  'base.grid.taskColumn.existingRecords':
    'Existing records start with an empty task status. Agents can claim them after you set them to “To do”.',
  'base.grid.taskColumn.statusDefaults':
    'Default options: Triage, To do, In progress, In review, Done, Canceled. They can be changed in the column settings after creation.',
  'base.grid.taskColumn.createCount': 'Create {count} columns',
  'base.grid.taskColumn.triage': 'Triage',
  'base.grid.taskColumn.triageHint': 'Agents do not claim',
  'base.grid.taskColumn.convertKeeps': 'After changing to “{type}”, existing content stays the same.',
  'base.grid.taskColumn.noStatus':
    'This table has no “Task status” column. Agents can claim tasks only after it is added.',
  'base.grid.taskColumn.headerTip': 'Task column · {type}: {description}',
  'base.grid.taskColumn.acceptanceHint':
    'Approving records the pass option, returning records the fail option, and a new delivery clears the result.',
  'base.grid.taskColumn.acceptanceOptionsHint':
    'Option names and colors can be changed. Options cannot be added or removed.',
  'base.grid.taskColumn.claimed':
    '{count} tasks are claimed. End the claims before changing or deleting this column.',
  'base.grid.taskColumn.missingTodo':
    'A task status column needs at least one option in the To do category. Change this column to “Status” first, set the option categories, and then change it to “Task status”.',
  'base.grid.taskColumn.stranded':
    '{doing} tasks in progress have no claim, and {review} tasks in review have no delivery record.',
  'base.grid.taskColumn.undoSkipped':
    'This table already has a task column of this kind, so the column was restored as a regular column.',
  'base.grid.taskColumn.option.triage': 'Triage',
  'base.grid.taskColumn.option.todo': 'To do',
  'base.grid.taskColumn.option.doing': 'In progress',
  'base.grid.taskColumn.option.review': 'In review',
  'base.grid.taskColumn.option.done': 'Done',
  'base.grid.taskColumn.option.canceled': 'Canceled',
  'base.grid.taskColumn.option.urgent': 'Urgent',
  'base.grid.taskColumn.option.high': 'High',
  'base.grid.taskColumn.option.normal': 'Normal',
  'base.grid.taskColumn.option.low': 'Low',
};

import { createSemanticRecordPort } from '@plugin/backend/semanticRecords';
import type { PluginSqliteDatabasePort } from '@plugin/backend/toolRuntime';
import type { SemanticFieldDefinition } from '@plugin/backend/semanticFields';
import type { BaseColumn, BaseLayout } from '../baseDocument/layout';
import type { BaseColumnTypeId } from '../../../shared/definitions/columnTypes';
import {
  TASK_COLUMNS,
  TASK_COLUMN_OPTIONS,
  type BaseColumnRole,
  type BaseColumnOptionInput,
} from '../../../shared/definitions/taskColumns';
import { toStoredTaskOptions } from '../../../shared/features/tasks/taskOptions';
import { scanRecords } from '../rowWindow/scanRecords';
import { ColumnFailure } from './typePreview';

export function checkTaskColumn(
  layout: BaseLayout,
  type: BaseColumnTypeId,
  role?: BaseColumnRole,
  source?: BaseColumn
) {
  if (!role) return;
  if (source && (role === 'acceptance' || role === 'prerequisites'))
    throw new ColumnFailure('task_column_create_only', '验收列和前置任务列仅支持新建。');
  const definition = TASK_COLUMNS.find(col => col.taskRole === role);
  if (definition?.type !== type)
    throw new ColumnFailure('invalid_task_roles', '列类型与任务用途不符。');
  const existing = layout.columns.find(c => c.taskRole === role && c !== source);
  if (existing)
    throw new ColumnFailure(
      'duplicate_task_column',
      `本表已有${definition.name}列“${existing.label ?? existing.columnId}”。`
    );
}

/** 宿主也可以直接领取记录，不能仅按进行中选项或插件交接记录估算。 */
export function requireNoClaims(
  db: PluginSqliteDatabasePort,
  project: string,
  containerId: string
) {
  const records = createSemanticRecordPort(db, project);
  let count = 0;
  for (const row of scanRecords(records, { containerId, sort: { kind: 'manual' } }, []))
    if (row.claimedByConversationId) count++;
  if (count)
    throw new ColumnFailure(
      'task_status_claimed',
      `有 ${count} 条任务正在被领取，结束领取后方可更改或删除此列。`,
      count
    );
}

export function checkTaskConversion(
  layout: BaseLayout,
  source: BaseColumn,
  field: SemanticFieldDefinition,
  type: BaseColumnTypeId,
  role?: BaseColumnRole
) {
  checkTaskColumn(layout, type, role, source);
  if (
    role === 'status' &&
    field.valueType === 'select' &&
    !field.options.some(o => o.category === 'todo')
  )
    throw new ColumnFailure(
      'task_status_missing_todo',
      '任务状态列至少需要一个待办类别的选项。请先修改选项类别。'
    );
}

/** 验收结论与 ID 的对应关系只在创建时确定，以后仅按 ID 校验，允许重排、改名、改色。 */
export function columnOptions(
  input: readonly BaseColumnOptionInput[] | undefined,
  role?: BaseColumnRole,
  source?: BaseColumn
) {
  if (role === 'acceptance' && input) {
    const ids = new Set(input.map(o => o.id));
    if (
      !source?.acceptance ||
      input.length !== 2 ||
      !ids.has(source.acceptance.passedId) ||
      !ids.has(source.acceptance.rejectedId) ||
      input.some(o => o.category != null)
    )
      throw new ColumnFailure('fixed_acceptance_options', '验收列的选项仅支持修改名称和颜色。');
  }
  const options = input ?? (role && TASK_COLUMN_OPTIONS[role]) ?? [];
  if (role !== 'status' && options.some(o => o.category === 'triage'))
    throw new ColumnFailure('invalid_definition', '仅任务状态列可设置待分诊类别。');
  const stored = toStoredTaskOptions(options, source?.unclaimableOptionIds);
  if (!source && role === 'status' && !stored.options.some(o => o.category === 'todo'))
    throw new ColumnFailure('task_status_missing_todo', '任务状态列至少需要一个待办类别的选项。');
  return stored;
}

export function taskSettings(
  role: BaseColumnRole | undefined,
  field: SemanticFieldDefinition,
  stored: ReturnType<typeof columnOptions>
) {
  if (!role) return {};
  if (role === 'acceptance')
    return {
      taskRole: role,
      acceptance: { passedId: field.options[0].id, rejectedId: field.options[1].id },
    };
  const marked = stored.unclaimableOptionIds(field.options);
  return { taskRole: role, ...(marked.length && { unclaimableOptionIds: marked }) };
}

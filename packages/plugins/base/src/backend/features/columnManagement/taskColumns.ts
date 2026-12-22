import type { SemanticRecordPort, SemanticRecordWhere } from '@plugin/backend/semanticRecords';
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
import { clipAgentText } from '../../shared/clipAgentText';
import { recordTitle, titleField, untitledRecordName } from '../rowWindow/relationTitles';
import { scanRecordPages } from '../rowWindow/scanRecords';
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

/** 选项更新和撤回都在布局事务内按宿主实际保存的类别检查，删掉的选项已变成空格。 */
export function checkClaimedStatusOptions(
  before: SemanticFieldDefinition,
  after: SemanticFieldDefinition,
  check: (where?: SemanticRecordWhere) => void
) {
  // 最后一个待办消失会使所有领取都无法释放。改名、调色和不影响进行中的编辑无需扫表。
  if (!after.options.some(o => o.category === 'todo')) return check();
  const doing = new Set(after.options.filter(o => o.category === 'doing').map(o => o.id));
  if (!before.options.some(o => o.category === 'doing' && !doing.has(o.id))) return;
  if (!doing.size) return check();
  check([{ kind: 'none_of', fieldId: after.id, optionIds: [...doing] }]);
}

/** 宿主也可以直接领取记录，不能仅按进行中选项或插件交接记录估算。 */
export function requireNoClaims(
  records: Pick<SemanticRecordPort, 'readWindow'>,
  containerId: string,
  columns: readonly BaseColumn[],
  where?: SemanticRecordWhere
) {
  const query = { containerId, sort: { kind: 'manual' }, where } as const;
  const field = titleField(columns);
  const samples: string[] = [];
  const limit = 5;
  let count = 0;
  for (const page of scanRecordPages(records, query, [])) {
    const held = page.rows.filter(row => row.claimedByConversationId);
    count += held.length;
    if (!held.length || samples.length === limit) continue;
    // 大表仍然只扫描领取信息，仅给含有样例的窗口补读标题。字段线程只能通过窗口读取记录。
    const titled = field && page.first
      ? records.readWindow({
          query, fieldIds: [field], limit: page.rows.length, start: { kind: 'at', cursor: page.first },
        })
      : page;
    if (titled.kind !== 'page') throw new Error('读取记录窗口时数据已变化。');
    for (const row of titled.rows) {
      if (!row.claimedByConversationId) continue;
      const title = recordTitle(row, field) ?? untitledRecordName;
      samples.push(`「${clipAgentText(title, 200)}」（${row.id}）`);
      if (samples.length === limit) break;
    }
  }
  if (count)
    throw new ColumnFailure(
      'task_status_claimed',
      `已有 ${count} 条任务被领取。结束领取后才能更改或删除此列。` +
        `已领取的任务${count > limit ? `（前 ${limit} 条）` : ''}包括${samples.join('、')}。`,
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
  // 只有单选和多选会保留原选项。由其他值生成的选项没有类别，名称为“待办”也不例外。
  if (role === 'status' && !field.options.some(o => o.category === 'todo'))
    throw new ColumnFailure(
      'task_status_missing_todo',
      '任务状态列至少需要一个待办类别的选项。请先将此列更改为“状态”类型，并为选项设置类别，再更改为“任务状态”。'
    );
}

/**
 * 验收结论与 ID 的对应关系只在创建时确定，以后仅按 ID 校验，允许重排、改名、改色。
 * 新建时可以按“通过、未通过”的顺序给两个选项起名（界面按语言传），ID 仍由后端登记；不传就用默认名。
 */
export function columnOptions(
  input: readonly BaseColumnOptionInput[] | undefined,
  role?: BaseColumnRole,
  source?: BaseColumn
) {
  if (role === 'acceptance' && input && !source) {
    // 新建规格本身不接受选项 ID，这里只管数量和类别。
    if (input.length !== 2 || input.some(o => o.category != null))
      throw new ColumnFailure(
        'fixed_acceptance_options',
        '新建验收列时只能传两个选项名称，依次表示通过、未通过，不带类别。'
      );
  } else if (role === 'acceptance' && input) {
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

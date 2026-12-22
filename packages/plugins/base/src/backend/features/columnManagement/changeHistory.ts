import { isDeepStrictEqual } from 'node:util';
import { taskColumnSettings } from '../../../shared/features/baseDocument/layout';
import { generationDefinition } from '../../../shared/features/generation/messages';
import { columnFormat } from '../../../shared/features/columnManagement/messages';
import { saveDisplaySnapshot } from './displaySnapshot';
import { z } from 'zod';
import type { PluginSqliteDatabasePort } from '@plugin/backend/toolRuntime';
import type { SemanticFieldPort } from '@plugin/backend/semanticFields';
import type { SemanticRecordWhere } from '@plugin/backend/semanticRecords';
import { checkClaimedStatusOptions } from './taskColumns';
import type { BaseColumn } from '../baseDocument/layout';
import { ColumnFailure } from './typePreview';
import { chosenDisplayType, withoutTaskSettings } from './projection';
import { BASE_CHOICE_DISPLAYS } from '../../../shared/definitions/columnOperations';
import { BASE_COLUMN_STORAGE, BASE_COLUMN_TYPE_IDS } from '../../../shared/definitions/columnTypes';
// 列存本表选定的显示类型；早期只记状态与单选，null 表示当时没有记录。
const style = z.enum(BASE_COLUMN_TYPE_IDS).nullable();
function taskSnapshot({ taskRole, unclaimableOptionIds, acceptance }: BaseColumn) {
  return {
    ...(taskRole && { taskRole }),
    ...(unclaimableOptionIds && { unclaimableOptionIds }),
    ...(acceptance && { acceptance }),
  };
}
const taskChange = z.strictObject({ before: taskColumnSettings, after: taskColumnSettings });
/**
 * 改型前布局里存的类型、格式设置和选项显示方式。布局各只有一份，改型后再改新类型的格式就会盖掉它，
 * 连续改型时更不止一份，所以每次改型各存一份。单选与状态的默认显示方式不同，也不能沿用改型后的值。
 */
const savedFormat = z.strictObject({
  type: z.enum(BASE_COLUMN_TYPE_IDS),
  settings: columnFormat.optional(),
  choiceDisplay: z.enum(BASE_CHOICE_DISPLAYS).optional(),
});
type SavedFormat = z.infer<typeof savedFormat>;
const entry = z.object({
  before_format: z
    .string()
    .transform(value => savedFormat.parse(JSON.parse(value)))
    .nullable(),
  task_change: z
    .string()
    .transform(value => taskChange.parse(JSON.parse(value)))
    .nullable(),
  field_id: z.string(),
  tag_id: z.string(),
  is_duplicate: z.union([z.literal(0), z.literal(1)]),
  local_only: z.union([z.literal(0), z.literal(1)]),
  before_style: style,
  before_generation: z.string().nullable(),
  after_style: style,
});
export function rememberChange(
  db: PluginSqliteDatabasePort,
  table: string,
  changeId: string,
  col: BaseColumn,
  tagId: string,
  after: BaseColumn,
  local: boolean,
  kind: 'confirm' | 'remove' | 'options' | 'rename',
  /** 仅改了显示类型时有值：只换任务用途的确认不动格式和生成设置，撤回也不能动。 */
  retyped?: { readonly generation: BaseColumn['generation'] }
) {
  const format: SavedFormat | undefined = retyped && {
    type: col.type,
    settings: col.settings,
    choiceDisplay: col.choiceDisplay,
  };
  const beforeTask = taskSnapshot(col),
    afterTask = taskSnapshot(after);
  db.prepare(
    'INSERT INTO base_column_changes(change_id,node_id,field_id,tag_id,local_only,before_style,after_style,before_generation,before_format,task_change) VALUES(?,?,?,?,?,?,?,?,?,?)'
  ).run(
    changeId,
    table,
    col.columnId,
    tagId,
    Number(local),
    chosenDisplayType(col),
    chosenDisplayType(after),
    retyped?.generation ? JSON.stringify(retyped.generation) : null,
    format ? JSON.stringify(format) : null,
    // 普通列改型后也可能被设为任务列，撤回旧改型不可覆盖后来选择的用途。
    kind !== 'confirm' && isDeepStrictEqual(beforeTask, afterTask)
      ? null
      : JSON.stringify({ before: beforeTask, after: afterTask })
  );
}
export function readColumnChange(db: PluginSqliteDatabasePort, table: string, changeId: string) {
  const saved = db
    .prepare('SELECT * FROM base_column_changes WHERE change_id = ? AND node_id = ?')
    .get(changeId, table);
  if (!saved) throw new ColumnFailure('change_not_found', '本表暂无可撤回的更改。');
  return entry.parse(saved);
}

export function undoColumnChange(
  db: PluginSqliteDatabasePort,
  table: string,
  changeId: string,
  columns: BaseColumn[],
  fieldsFor: (tag: string) => SemanticFieldPort,
  requireNoClaims: (where?: SemanticRecordWhere) => void,
  commit?: () => ReturnType<SemanticFieldPort['undo']>
) {
  const history = readColumnChange(db, table, changeId);
  const col = columns.find(c => c.columnId === history.field_id);
  if (!col) throw new ColumnFailure('undo_conflict', '此列已从本表移除。');
  const task = history.task_change;
  if (task && !isDeepStrictEqual(taskSnapshot(col), task.after))
    throw new ColumnFailure('undo_conflict', '此列的任务用途或选项已更改，无法撤回。');
  if (
    col.taskRole === 'status' &&
    (history.is_duplicate || (task && task.before.taskRole !== 'status'))
  )
    requireNoClaims();
  if (history.is_duplicate) {
    const fields = fieldsFor(history.tag_id);
    fields.remove(col.columnId);
    saveDisplaySnapshot(db, fields, col.columnId);
    db.prepare('DELETE FROM base_column_changes WHERE change_id = ?').run(changeId);
    return {
      columns: columns.filter(c => c !== col),
      columnId: col.columnId,
      savedFiltersSkipped: 0,
      removedCopy: true,
      skippedTaskRole: undefined,
    };
  }
  const generation =
    history.before_generation === null
      ? undefined
      : generationDefinition.parse(JSON.parse(history.before_generation));
  if (generation && col.generation)
    throw new ColumnFailure('undo_conflict', '此列已新增生成设置，无法撤回之前的类型更改。');
  const styleChanged = history.before_style !== history.after_style;
  if (styleChanged && (chosenDisplayType(col) !== history.after_style || (!task && col.taskRole)))
    throw new ColumnFailure('undo_conflict', '此列的显示方式或任务用途已更改，无法撤回之前的更改。');
  const fields = fieldsFor(history.tag_id);
  const localStorage = history.after_style && BASE_COLUMN_STORAGE[history.after_style];
  const current = history.local_only || col.taskRole === 'status'
    ? fields.list().find(f => f.id === col.columnId)
    : undefined;
  if (history.local_only && current?.valueType !== localStorage)
    throw new ColumnFailure('undo_conflict', '此列类型已更改，无法恢复之前的显示设置。');
  const savedFiltersSkipped = history.local_only
    ? 0
    : (commit ? commit() : fields.undo(changeId)).savedFiltersSkipped;
  const restoredField = saveDisplaySnapshot(db, fields, col.columnId);
  // 撤回新增的选项也会清空后来才写入的格子，任务用途本身可能完全没变。
  if (col.taskRole === 'status' && current && restoredField)
    checkClaimedStatusOptions(current, restoredField, requireNoClaims);
  db.prepare('DELETE FROM base_column_changes WHERE change_id = ?').run(changeId);
  // 后建的同类列优先。撤回仍恢复原值和显示类型，不把已有任务切换到历史列。
  const role = task?.before.taskRole;
  const skippedTaskRole =
    role && columns.some(c => c !== col && c.taskRole === role) ? role : undefined;
  let restored = restoreColumn(
    col,
    styleChanged,
    history.before_style,
    generation,
    history.before_format
  );
  if (task) restored = { ...withoutTaskSettings(restored), ...(!skippedTaskRole && task.before) };
  return {
    columns: columns.map(c => (c === col ? restored : c)),
    skippedTaskRole,
    columnId: col.columnId,
    savedFiltersSkipped,
  };
}

/**
 * 撤回时回到改型前选定的显示类型；旧的 selectStyle 一并去掉，避免它盖过恢复的值。
 * 别处改过共享字段的存储时，选定的显示类型可能前后相同，格式仍可能被改型后的设置盖掉，也要恢复。
 */
function restoreColumn(
  col: BaseColumn,
  styleChanged: boolean,
  before: z.infer<typeof style>,
  generation: BaseColumn['generation'],
  format: SavedFormat | null
): BaseColumn {
  if (!styleChanged && !format) return generation ? { ...col, generation } : col;
  const rest: BaseColumn = { ...col, ...(format && { type: format.type }) };
  delete rest.selectStyle;
  delete rest.displayType;
  if (format) {
    delete rest.settings;
    delete rest.choiceDisplay;
    if (format.settings) rest.settings = format.settings;
    if (format.choiceDisplay) rest.choiceDisplay = format.choiceDisplay;
  }
  return {
    ...rest,
    // 与 type 相同的显示类型是多余的，不写，撤回后的正文与改型前逐字一致。
    ...(before && before !== rest.type && { displayType: before }),
    ...(generation && { generation }),
  };
}

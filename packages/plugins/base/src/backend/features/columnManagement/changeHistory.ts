import { isDeepStrictEqual } from 'node:util';
import { taskColumnSettings } from '../../../shared/features/baseDocument/layout';
import { generationDefinition } from '../../../shared/features/generation/messages';
import { saveDisplaySnapshot } from './displaySnapshot';
import { z } from 'zod';
import type { PluginSqliteDatabasePort } from '@plugin/backend/toolRuntime';
import type { SemanticFieldPort } from '@plugin/backend/semanticFields';
import type { BaseColumn } from '../baseDocument/layout';
import { ColumnFailure } from './typePreview';
import { chosenDisplayType, withoutTaskSettings } from './projection';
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
const entry = z.object({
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
  previousGeneration?: BaseColumn['generation']
) {
  const beforeTask = taskSnapshot(col),
    afterTask = taskSnapshot(after);
  db.prepare(
    'INSERT INTO base_column_changes(change_id,node_id,field_id,tag_id,local_only,before_style,after_style,before_generation,task_change) VALUES(?,?,?,?,?,?,?,?,?)'
  ).run(
    changeId,
    table,
    col.columnId,
    tagId,
    Number(local),
    chosenDisplayType(col),
    chosenDisplayType(after),
    previousGeneration ? JSON.stringify(previousGeneration) : null,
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
  if (!saved) throw new ColumnFailure('change_not_found', '这张表中没有可撤销的更改。');
  return entry.parse(saved);
}

export function undoColumnChange(
  db: PluginSqliteDatabasePort,
  table: string,
  changeId: string,
  columns: BaseColumn[],
  fieldsFor: (tag: string) => SemanticFieldPort,
  requireNoClaims: () => void,
  commit?: () => ReturnType<SemanticFieldPort['undo']>
) {
  const history = readColumnChange(db, table, changeId);
  const col = columns.find(c => c.columnId === history.field_id);
  if (!col) throw new ColumnFailure('undo_conflict', '这一列已从表中移除。');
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
    throw new ColumnFailure('undo_conflict', '这列后来配置了生成设置，无法撤销先前的改型。');
  const styleChanged = history.before_style !== history.after_style;
  if (styleChanged && (chosenDisplayType(col) !== history.after_style || (!task && col.taskRole)))
    throw new ColumnFailure('undo_conflict', '这列的显示方式后来又改过，无法撤销先前的更改。');
  const fields = fieldsFor(history.tag_id);
  const localStorage = history.after_style && BASE_COLUMN_STORAGE[history.after_style];
  if (
    history.local_only &&
    fields.list().find(f => f.id === col.columnId)?.valueType !== localStorage
  )
    throw new ColumnFailure('undo_conflict', '这列的类型已更改，无法撤销先前的显示设置。');
  const savedFiltersSkipped = history.local_only
    ? 0
    : (commit ? commit() : fields.undo(changeId)).savedFiltersSkipped;
  saveDisplaySnapshot(db, fields, col.columnId);
  db.prepare('DELETE FROM base_column_changes WHERE change_id = ?').run(changeId);
  // 后建的同类列优先。撤回仍恢复原值和显示类型，不把已有任务切换到历史列。
  const role = task?.before.taskRole;
  const skippedTaskRole =
    role && columns.some(c => c !== col && c.taskRole === role) ? role : undefined;
  let restored = restoreColumn(col, styleChanged, history.before_style, generation);
  if (task) restored = { ...withoutTaskSettings(restored), ...(!skippedTaskRole && task.before) };
  return {
    columns: columns.map(c => (c === col ? restored : c)),
    skippedTaskRole,
    columnId: col.columnId,
    savedFiltersSkipped,
  };
}

/** 撤回时回到改型前选定的显示类型；旧的 selectStyle 一并去掉，避免它盖过恢复的值。 */
function restoreColumn(
  col: BaseColumn,
  styleChanged: boolean,
  before: z.infer<typeof style>,
  generation: BaseColumn['generation']
): BaseColumn {
  if (!styleChanged) return generation ? { ...col, generation } : col;
  const rest: BaseColumn = { ...col };
  delete rest.selectStyle;
  delete rest.displayType;
  return {
    ...rest,
    // 与 type 相同的显示类型是多余的，不写，撤回后的正文与改型前逐字一致。
    ...(before && before !== rest.type && { displayType: before }),
    ...(generation && { generation }),
  };
}

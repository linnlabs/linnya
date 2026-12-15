import type { PluginMigrationDefinition } from '@plugin/backend/pluginMigration';
import type { SemanticRecordPort } from '@plugin/backend/semanticRecords';
import type { PluginSqliteDatabasePort } from '@plugin/backend/toolRuntime';
import { taskNote } from '../../../shared/features/tasks/messages';
import { TaskFailure } from './functions/resolveTaskBindings';
import { taskScope } from './query';
import { noteAuthor, presentNote } from './noteAuthor';

const storedNote = taskNote.omit({ authorKind: true }).extend(noteAuthor.shape);

export const taskNoteTimeMigration: PluginMigrationDefinition = {
  version: 7,
  description: 'Task note timestamps',
  up(db) {
    db.exec(`ALTER TABLE base_task_reviews ADD COLUMN created_at INTEGER;
      ALTER TABLE base_task_handoffs ADD COLUMN created_at INTEGER`);
  },
};

export function readTaskNotes(
  db: PluginSqliteDatabasePort,
  project: string,
  records: SemanticRecordPort,
  table: string,
  rowId: string,
  audience: 'ui' | 'cli'
) {
  taskScope(db, project, records).requireBindings(table);
  const row = records.read(rowId);
  if (!row || row.containerId !== table || row.inTrash)
    throw new TaskFailure('record_unavailable', '本表中未找到此活动任务。');
  // 同一行的版本跨交接和审核递增；旧记录缺少时间时也能还原发生顺序。
  return db
    .prepare(
      `SELECT action || ':' || row_id || ':' || version AS id, action AS kind,
    note, created_at AS createdAt, authorLabel, authorConversationId FROM (
      SELECT row_id, version, action, note, created_at, author_label AS authorLabel,
        author_conversation_id AS authorConversationId FROM base_task_reviews
      WHERE table_id=? AND row_id=? AND action IN ('return','approve')
      UNION ALL
      SELECT row_id, version, action, note, created_at,
        json_extract(receipt_json,'$.authorLabel'), conversation_id FROM base_task_handoffs
      WHERE table_id=? AND row_id=? AND action IN ('submit','release')
    ) WHERE trim(note)<>'' ORDER BY version DESC`
    )
    .all(table, rowId, table, rowId)
    .map(raw => presentNote(storedNote.parse(raw), audience));
}

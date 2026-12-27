import type { PluginSqliteDatabasePort } from '@plugin/backend/toolRuntime';
import type { PluginMigrationDefinition } from '@plugin/backend/pluginMigration';
import { z } from 'zod';
import { noteAuthor, type NoteAuthor } from './noteAuthor';

// 意见属于审核活动，不能占用字段值的历史版本。回执和状态变更共用写事务。
export const reviewMigration: PluginMigrationDefinition = {
  version: 3,
  description: 'Task review activity',
  up(db) {
    db.exec(`CREATE TABLE base_task_reviews (
  table_id TEXT NOT NULL REFERENCES base_documents(node_id) ON DELETE CASCADE,
  row_id TEXT NOT NULL, version INTEGER NOT NULL, action TEXT NOT NULL,
  note TEXT NOT NULL, intent TEXT NOT NULL, PRIMARY KEY(table_id,row_id,version), UNIQUE(table_id,intent)
)`);
  },
};
// 旧版本的审核只能由界面用户发起；新增的 Agent 退回必须与意见一起保存当时的署名。
export const reviewAuthorMigration: PluginMigrationDefinition = {
  version: 14,
  description: 'Task review authors',
  up(db) {
    db.exec(`ALTER TABLE base_task_reviews ADD COLUMN author_label TEXT;
      ALTER TABLE base_task_reviews ADD COLUMN author_conversation_id TEXT`);
  },
};
const review = noteAuthor.extend({
  rowId: z.string(),
  version: z.number(),
  action: z.enum(['return', 'approve', 'reclaim', 'cancel']),
  note: z.string(),
});
// 早期审核没有记录时刻，按原始事实保留空值。
const datedReview = review.extend({ at: z.number().nullable() });
export function latestPageReviews(
  db: PluginSqliteDatabasePort,
  table: string,
  ids: readonly string[]
) {
  const rows = db
    .prepare(
      `SELECT h.row_id AS rowId, h.version, h.action, h.note, h.created_at AS at, h.author_label AS authorLabel,
      h.author_conversation_id AS authorConversationId FROM json_each(?) page
    JOIN base_task_reviews h ON h.table_id=? AND h.row_id=page.value AND h.version=(
      SELECT max(latest.version) FROM base_task_reviews latest WHERE latest.table_id=h.table_id AND latest.row_id=h.row_id
    )`
    )
    .all(JSON.stringify(ids), table);
  return new Map(
    rows.map(raw => {
      const result = datedReview.parse(raw);
      return [result.rowId, result];
    })
  );
}
const userReview = review.pick({ rowId: true, version: true, action: true, note: true }).extend({ at: z.number() });

/** 未记时间的旧审核不能参与时间翻页。没有名称的 Agent 仍有对话署名。 */
export function readUserReviews(db: PluginSqliteDatabasePort, table: string, before: number, limit: number, offset: number) {
  return db.prepare(`SELECT row_id AS rowId, version, action, note, created_at AS at FROM base_task_reviews
    WHERE table_id=? AND created_at < ? AND author_label IS NULL AND author_conversation_id IS NULL
    ORDER BY created_at DESC, rowid DESC LIMIT ? OFFSET ?`)
    .all(table, before, limit, offset).map(raw => userReview.parse(raw));
}

export function latestReturnedRowIds(db: PluginSqliteDatabasePort, table: string): string[] {
  return db
    .prepare(
      `SELECT h.row_id FROM base_task_reviews h
    WHERE h.table_id=? AND h.action='return'
      AND NOT EXISTS(SELECT 1 FROM base_task_reviews newer WHERE newer.table_id=h.table_id
        AND newer.row_id=h.row_id AND newer.version>h.version)`
    )
    .all(table)
    .map(row => z.object({ row_id: z.string() }).parse(row).row_id);
}

export function saveReview(
  db: PluginSqliteDatabasePort,
  table: string,
  rowId: string,
  version: number,
  action: string,
  note: string,
  key: string,
  author: NoteAuthor
) {
  db.prepare(
    'INSERT INTO base_task_reviews(table_id,row_id,version,action,note,intent,created_at,author_label,author_conversation_id) VALUES(?,?,?,?,?,?,?,?,?)'
  ).run(
    table,
    rowId,
    version,
    action,
    note,
    key,
    Date.now(),
    author.authorLabel,
    author.authorConversationId
  );
}
export function priorReview(db: PluginSqliteDatabasePort, table: string, key: string) {
  const raw = db
    .prepare(
      'SELECT row_id AS rowId, version, action, note, author_label AS authorLabel, author_conversation_id AS authorConversationId FROM base_task_reviews WHERE table_id=? AND intent=?'
    )
    .get(table, key);
  return raw ? review.parse(raw) : null;
}

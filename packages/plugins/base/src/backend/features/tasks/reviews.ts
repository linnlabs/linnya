import type { PluginSqliteDatabasePort } from '@plugin/backend/toolRuntime';
import type { PluginMigrationDefinition } from '@plugin/backend/pluginMigration';
import { z } from 'zod';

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
const review = z.object({
  rowId: z.string(),
  version: z.number(),
  action: z.enum(['return', 'approve', 'reclaim', 'cancel']),
  note: z.string(),
});
export function latestPageReviews(
  db: PluginSqliteDatabasePort,
  table: string,
  ids: readonly string[]
) {
  const rows = db
    .prepare(
      `SELECT h.row_id AS rowId, h.version, h.action, h.note FROM json_each(?) page
    JOIN base_task_reviews h ON h.table_id=? AND h.row_id=page.value AND h.version=(
      SELECT max(latest.version) FROM base_task_reviews latest WHERE latest.table_id=h.table_id AND latest.row_id=h.row_id
    )`
    )
    .all(JSON.stringify(ids), table);
  return new Map(
    rows.map(raw => {
      const result = review.parse(raw);
      return [result.rowId, result];
    })
  );
}
export function latestReturnedRowIds(db: PluginSqliteDatabasePort, table: string): string[] {
  return db.prepare(`SELECT h.row_id FROM base_task_reviews h
    WHERE h.table_id=? AND h.action='return'
      AND NOT EXISTS(SELECT 1 FROM base_task_reviews newer WHERE newer.table_id=h.table_id
        AND newer.row_id=h.row_id AND newer.version>h.version)`).all(table)
    .map(row => z.object({ row_id: z.string() }).parse(row).row_id);
}

export function saveReview(
  db: PluginSqliteDatabasePort,
  table: string,
  rowId: string,
  version: number,
  action: string,
  note: string,
  key: string
) {
  db.prepare(
    'INSERT INTO base_task_reviews(table_id,row_id,version,action,note,intent,created_at) VALUES(?,?,?,?,?,?,?)'
  ).run(table, rowId, version, action, note, key, Date.now());
}
export function priorReview(db: PluginSqliteDatabasePort, table: string, key: string) {
  const raw = db
    .prepare(
      'SELECT row_id AS rowId, version, action, note FROM base_task_reviews WHERE table_id=? AND intent=?'
    )
    .get(table, key);
  return raw ? review.parse(raw) : null;
}

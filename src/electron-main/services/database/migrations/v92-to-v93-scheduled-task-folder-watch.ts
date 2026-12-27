import type Database from 'better-sqlite3';
import {
  SCHEDULED_TASK_RUNS_INDEX_DDLS,
  SCHEDULED_TASK_RUNS_TABLE_DDL,
} from '../../../../app-hosts/linnya/adapters/persistence/scheduled-tasks/schema-providers';

interface TableColumnRow {
  readonly name: string;
}

interface TableSqlRow {
  readonly sql: string | null;
}

function hasTable(db: Database.Database, name: string): boolean {
  return Boolean(
    db.prepare<[string], { name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?").get(name),
  );
}

/**
 * 为已存在的 `scheduled_tasks` 补齐 `watch_folder` 开关，并原地重建 `scheduled_task_runs`
 * 以放宽 `trigger` 的 CHECK 约束接纳 `folder_change`。
 *
 * SQLite 无法通过 ALTER TABLE 修改列 CHECK 约束，因此沿用 v78→v79 的做法：保留 rowid、
 * 历史记录、独立回执（deliveries_json）、命令结果与全部索引，不改写原定时计划。
 */
export function migrateV92ToV93ScheduledTaskFolderWatch(db: Database.Database): void {
  if (hasTable(db, 'scheduled_tasks')) {
    const columns = new Set(
      db.prepare<[], TableColumnRow>('PRAGMA table_info(scheduled_tasks)').all().map(column => column.name),
    );
    if (!columns.has('watch_folder')) {
      db.exec('ALTER TABLE scheduled_tasks ADD COLUMN watch_folder INTEGER NOT NULL DEFAULT 0 CHECK(watch_folder IN (0, 1))');
    }
  }

  if (!hasTable(db, 'scheduled_task_runs')) return;
  const tableSql = db
    .prepare<[string], TableSqlRow>("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?")
    .get('scheduled_task_runs')?.sql ?? '';
  // 从更老基线（如 v68 夹具）一路升级时，表已由当前 schema provider 建好，无需重复搬行。
  if (tableSql.includes("'folder_change'")) return;

  const existingColumns = new Set(
    db.prepare<[], TableColumnRow>('PRAGMA table_info(scheduled_task_runs)').all().map(column => column.name),
  );
  const columnOr = (name: string, fallback: string) => (existingColumns.has(name) ? name : fallback);

  const targetColumns = [
    'id',
    'task_id',
    'planned_at',
    'planned_local',
    'time_zone',
    'trigger',
    'status',
    'reason',
    'command_result_json',
    'deliveries_json',
    'skipped_count',
    'conversation_id',
    'run_id',
    'permission_level',
    'permission_raised_from',
    'model_config_id',
    'schedule_generation',
    'started_at',
    'ended_at',
    'unread_since_at',
    'viewed_at',
    'approval_notified_at',
    'approval_pending',
  ] as const;

  const selectColumns = [
    'id',
    'task_id',
    'planned_at',
    columnOr('planned_local', 'NULL'),
    columnOr('time_zone', 'NULL'),
    'trigger',
    'status',
    'reason',
    columnOr('command_result_json', 'NULL'),
    columnOr('deliveries_json', 'NULL'),
    'skipped_count',
    'conversation_id',
    'run_id',
    'permission_level',
    columnOr('permission_raised_from', 'NULL'),
    'model_config_id',
    'schedule_generation',
    'started_at',
    'ended_at',
    columnOr('unread_since_at', "CASE WHEN status = 'completed' THEN ended_at ELSE NULL END"),
    'viewed_at',
    'approval_notified_at',
    columnOr('approval_pending', "CASE WHEN status = 'admitted' AND approval_notified_at IS NOT NULL THEN 1 ELSE 0 END"),
  ] as const;

  db.exec('ALTER TABLE scheduled_task_runs RENAME TO scheduled_task_runs_v92');
  const oldIndexes = db
    .prepare<[], { name: string }>(`
      SELECT name FROM sqlite_master
      WHERE type = 'index' AND tbl_name = 'scheduled_task_runs_v92' AND sql IS NOT NULL
    `)
    .all();
  for (const { name } of oldIndexes) {
    db.exec(`DROP INDEX "${name.split('"').join('""')}"`);
  }

  db.exec(SCHEDULED_TASK_RUNS_TABLE_DDL);
  db.exec(`
    INSERT INTO scheduled_task_runs (rowid, ${targetColumns.join(', ')})
    SELECT rowid, ${selectColumns.join(', ')}
    FROM scheduled_task_runs_v92
    ORDER BY rowid
  `);
  db.exec('DROP TABLE scheduled_task_runs_v92');
  for (const indexDdl of SCHEDULED_TASK_RUNS_INDEX_DDLS) {
    db.exec(indexDdl);
  }
}

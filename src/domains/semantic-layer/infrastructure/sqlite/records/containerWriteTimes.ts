import type Database from 'better-sqlite3';

const now = "CAST(ROUND(unixepoch('subsec')*1000) AS INTEGER)";
function stamp(container: string) {
  return `INSERT INTO semantic_record_write_times(container_id,written_at) VALUES(${container},${now})
    ON CONFLICT(container_id) DO UPDATE SET written_at=excluded.written_at WHERE excluded.written_at>written_at`;
}
/** 数据水位涵盖改值、改型、回收和清空。来源与领取活动可以单独写入而不推进水位。 */
export const containerWriteTimeSchema = [
  `CREATE TABLE IF NOT EXISTS semantic_record_write_times(container_id TEXT PRIMARY KEY REFERENCES semantic_record_containers(id) ON DELETE CASCADE,
    written_at INTEGER NOT NULL) WITHOUT ROWID`,
  `CREATE TRIGGER IF NOT EXISTS semantic_stamp_content AFTER UPDATE OF data_revision ON semantic_record_containers
    WHEN NEW.data_revision<>OLD.data_revision BEGIN ${stamp('NEW.id')}; END`,
  ...['semantic_record_cell_sources', 'semantic_record_activity'].flatMap(table =>
    ['INSERT', 'UPDATE'].map(
      event =>
        `CREATE TRIGGER IF NOT EXISTS semantic_stamp_${table}_${event} AFTER ${event} ON ${table}
      WHEN NOT EXISTS(SELECT 1 FROM semantic_retype_publications WHERE state='publishing') BEGIN ${stamp('(SELECT container_id FROM semantic_records WHERE id=NEW.record_id)')}; END`
    )
  ),
];
export function stampRecordMove(db: Database.Database, container: string) {
  db.prepare(stamp('?')).run(container);
}
export function readContainerWriteTimes(
  db: Database.Database,
  ids: readonly string[],
  by: 'container' | 'owned_tag',
  active: (id: string) => boolean
) {
  const lookup =
    by === 'owned_tag' ? 'JOIN semantic_record_container_tags t ON t.tag_id=q.value' : '';
  const container = by === 'owned_tag' ? 't.container_id' : 'q.value';
  const rows = db
    .prepare<[string], { id: string; container: string; at: number | null }>(
      `SELECT q.value AS id, ${container} AS container,w.written_at AS at
    FROM json_each(?) q ${lookup} LEFT JOIN semantic_record_write_times w ON w.container_id=${container}`
    )
    .all(JSON.stringify([...new Set(ids)]));
  return Object.fromEntries(rows.filter(r => active(r.container)).map(r => [r.id, r.at]));
}

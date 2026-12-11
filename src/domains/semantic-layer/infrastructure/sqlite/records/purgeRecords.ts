import type Database from 'better-sqlite3';

/** 隐式隐藏的活动行不出现在回收站列表；彻底删除其容器时要计入预览，逐批清掉。 */
export function planRecordPurge(
  db: Database.Database,
  documents: string,
  project: string,
  containers: string[],
  selection: 'all' | 'containers' | { id: string }
) {
  // 整列结构改动推进对象内容版本，回收与恢复推进行水位。清空确认需要比对两者。
  const version = "(SELECT v.revision FROM semantic_object_values v WHERE v.object_kind='record' AND v.object_id=r.id) AS content_revision";
  const contained = `SELECT r.id,r.container_id,r.changed_revision,${version} FROM json_each(@containers) c JOIN semantic_records r ON r.container_id=c.value`;
  const explicit = `SELECT r.id,r.container_id,r.changed_revision,${version} FROM semantic_records r JOIN (${documents}) d ON d.id=r.container_id
    WHERE d.project_id=@project AND r.deleted_at IS NOT NULL`;
  const sql =
    typeof selection === 'object'
      ? `${explicit} AND r.id=@id`
      : selection === 'containers'
        ? contained
        : `${contained} UNION ALL ${explicit} AND d.deleted_at IS NULL`;
  const params =
    typeof selection === 'object'
      ? { project, id: selection.id }
      : selection === 'containers'
        ? { containers: JSON.stringify(containers) }
        : { project, containers: JSON.stringify(containers) };
  return db
    .prepare<
      unknown[],
      { id: string; container_id: string; changed_revision: number; content_revision: number | null }
    >(`${sql} ORDER BY 1`)
    .all(params);
}
export function reservePurgeRecords(
  db: Database.Database,
  operation: string,
  rows: readonly { id: string }[]
) {
  db.prepare(
    'INSERT INTO semantic_purge_records(record_id,operation) SELECT value,? FROM json_each(?)'
  ).run(operation, JSON.stringify(rows.map(r => r.id)));
}
export function purgeRecordBatch(db: Database.Database, operation: string, limit: number) {
  return db
    .prepare(
      `DELETE FROM semantic_records WHERE id IN (SELECT record_id FROM semantic_purge_records WHERE operation=? LIMIT ?)`
    )
    .run(operation, limit).changes;
}
export function recordPendingPurge(db: Database.Database, id: string) {
  return !!db.prepare('SELECT 1 FROM semantic_purge_records WHERE record_id=?').get(id);
}

import type Database from 'better-sqlite3';

/** 旧的单格来源没有独立时钟，升级只采用当前内容或现存行账目中可证实的最后时刻。 */
export function migrateV83ToV84RecordWriteTimes(db: Database.Database) {
  db.exec(`INSERT INTO semantic_record_write_times(container_id,written_at)
    SELECT container_id,max(at) FROM (
      SELECT r.container_id,v.updated_at AS at FROM semantic_records r JOIN semantic_object_values v ON v.record_id=r.id
      UNION ALL SELECT r.container_id,e.recorded_at FROM action_ledger_record_entries e JOIN semantic_records r ON r.id=e.record_id
    ) GROUP BY container_id ON CONFLICT(container_id) DO UPDATE SET written_at=max(written_at,excluded.written_at)`);
}

import Database from 'better-sqlite3';
import { expect, it } from 'vitest';
import { runMigrationStep } from '../../migrations';
import { containerWriteTimeSchema } from '../../../../../domains/semantic-layer/infrastructure/sqlite/records/containerWriteTimes';

it('升级后保留两个容器各自最近的内容或移动时刻，空容器不借用文档时间', () => {
  const db = new Database(':memory:');
  try {
    db.pragma('foreign_keys=ON');
    db.exec(`CREATE TABLE semantic_record_containers(id TEXT PRIMARY KEY);
      CREATE TABLE semantic_records(id TEXT PRIMARY KEY,container_id TEXT NOT NULL);
      CREATE TABLE semantic_object_values(record_id TEXT,updated_at INTEGER);
      CREATE TABLE action_ledger_record_entries(record_id TEXT,recorded_at INTEGER);
      INSERT INTO semantic_record_containers VALUES ('a'),('b'),('empty');
      INSERT INTO semantic_records VALUES ('a1','a'),('a2','a'),('b1','b');
      INSERT INTO semantic_object_values VALUES ('a1',100),('a2',150),('b1',300),(NULL,999);
      INSERT INTO action_ledger_record_entries VALUES ('a1',200),('b1',250)`);
    db.exec(containerWriteTimeSchema[0]);
    runMigrationStep(db, 83);
    expect(
      db
        .prepare(
          'SELECT container_id,written_at FROM semantic_record_write_times ORDER BY container_id'
        )
        .all()
    ).toEqual([
      { container_id: 'a', written_at: 200 },
      { container_id: 'b', written_at: 300 },
    ]);
    expect(db.pragma('foreign_key_check')).toEqual([]);
  } finally {
    db.close();
  }
});

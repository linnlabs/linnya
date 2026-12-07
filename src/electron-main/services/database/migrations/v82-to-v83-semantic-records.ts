import fs from 'node:fs';
import type Database from 'better-sqlite3';
import { semanticObjectTables } from '../../../../domains/semantic-layer/infrastructure/sqlite/semanticObjectTables';

/** 保留原始表一个版本；旧 CHECK 放行过的无主行必须由 owner 核查，不猜测其归属。 */
export function migrateV82ToV83SemanticRecords(db: Database.Database): void {
  // 更早的发行库在迁移前已经由 provider 补建了当前空表。
  const pending = semanticObjectTables.filter(({ table }) =>
    !db.prepare('SELECT 1 FROM pragma_table_info(?) WHERE name = ?').get(table, 'record_id'));
  if (pending.length && !db.memory) {
    const sizes = db.prepare<[string], { sourceBytes: number; reusable: number }>(`SELECT
      coalesce(sum(pgsize),0) AS sourceBytes,
      (SELECT page_size * freelist_count FROM pragma_page_size, pragma_freelist_count) AS reusable
      FROM dbstat('main',1) WHERE name IN (SELECT name FROM sqlite_schema WHERE tbl_name IN (SELECT value FROM json_each(?)))`)
      .get(JSON.stringify(pending.map(({ table }) => table)));
    if (!sizes) throw new Error('无法估算语义对象迁移空间');
    // 新页先进入 WAL，检查点写回数据库时允许复用空闲页。这里只按受影响的表和索引估算。
    const required = sizes.sourceBytes + Math.max(0, sizes.sourceBytes - sizes.reusable);
    const space = fs.statfsSync(db.name);
    if (space.bavail * space.bsize < required) throw new Error(`磁盘空间不足，语义对象升级预计需要 ${required} 字节`);
  }
  for (const { table, archive, currentSchema } of pending) {
    const orphan = db.prepare<[], { object_kind: string; object_id: string }>(`SELECT object_kind, object_id FROM ${table}
      WHERE NOT ((object_kind = 'document' AND document_id IS object_id AND conversation_id IS NULL)
        OR (object_kind = 'conversation' AND conversation_id IS object_id AND document_id IS NULL)) LIMIT 1`).get();
    if (orphan) throw new Error(`语义对象归属缺失：${table} ${orphan.object_kind}/${orphan.object_id}，请核查原库`);
    // 只替换 provider 预建的空归档占位表。原表通过改名留在库内，原始 JSONB 和版本均可核对。
    if (db.prepare(`SELECT 1 FROM ${archive} LIMIT 1`).get()) throw new Error(`语义对象升级归档已存在：${archive}`);
    db.exec(`DROP TABLE ${archive}; ALTER TABLE ${table} RENAME TO ${archive}`);
    // SQLite 改表名不会改索引名；正式索引与归档的级联索引由 provider 在迁移后建立。
    for (const suffix of ['document', 'conversation', ...(table === 'semantic_object_tags' ? ['tag'] : [])]) {
      db.exec(`DROP INDEX IF EXISTS idx_${table}_${suffix}`);
    }
    db.exec(currentSchema);
    const columns = db.prepare<[string], { name: string }>('SELECT name FROM pragma_table_info(?) ORDER BY cid')
      .all(archive).map(col => `"${col.name.replace(/"/g, '""')}"`).join(', ');
    db.exec(`INSERT INTO ${table} (${columns}) SELECT ${columns} FROM ${archive}`);
  }
}

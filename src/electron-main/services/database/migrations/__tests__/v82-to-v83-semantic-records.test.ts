import fs from 'node:fs';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, expect, it, vi } from 'vitest';
import { SEMANTIC_LAYER_SCHEMAS } from '../../../../../domains/semantic-layer/infrastructure/sqlite/semanticLayer.schema';
import { migrateV82ToV83SemanticRecords } from '../v82-to-v83-semantic-records';

const databases: Database.Database[] = [];
afterEach(() => databases.splice(0).forEach(db => db.close()));
function previous(path = ':memory:') {
  const db = new Database(path);
  databases.push(db);
  db.pragma('foreign_keys = ON');
  db.exec(`CREATE TABLE workspace_nodes (id TEXT PRIMARY KEY); CREATE TABLE conversations (conversation_id TEXT PRIMARY KEY);
    INSERT INTO workspace_nodes VALUES ('owner'); INSERT INTO conversations VALUES ('owner')`);
  // 固定紧邻版本实际接受的身份合同，包括 CHECK 对 NULL 的旧行为。
  const columns = `object_kind TEXT NOT NULL, object_id TEXT NOT NULL,
    document_id TEXT REFERENCES workspace_nodes(id) ON DELETE CASCADE,
    conversation_id TEXT REFERENCES conversations(conversation_id) ON DELETE CASCADE`;
  const check = `CHECK ((object_kind = 'document' AND document_id = object_id AND conversation_id IS NULL)
    OR (object_kind = 'conversation' AND conversation_id = object_id AND document_id IS NULL))`;
  db.exec(`CREATE TABLE semantic_object_tags (${columns}, tag_id TEXT NOT NULL REFERENCES semantic_tags(id) ON DELETE CASCADE,
    created_at INTEGER NOT NULL, ${check}, PRIMARY KEY(object_kind,object_id,tag_id)) WITHOUT ROWID;
    CREATE TABLE semantic_object_values (${columns}, revision INTEGER NOT NULL, property_values BLOB NOT NULL,
      updated_at INTEGER NOT NULL, ${check}, PRIMARY KEY(object_kind,object_id)) WITHOUT ROWID;
    CREATE TABLE semantic_object_versions (${columns}, revision INTEGER NOT NULL, tag_ids_json TEXT NOT NULL,
      property_values BLOB NOT NULL, recorded_at INTEGER NOT NULL, ${check}, PRIMARY KEY(object_kind,object_id,revision)) WITHOUT ROWID`);
  for (const ddl of SEMANTIC_LAYER_SCHEMAS.filter(sql => sql.startsWith('CREATE TABLE'))) db.exec(ddl);
  db.exec(`INSERT INTO semantic_tags (id, name, name_key, created_at) VALUES ('tag','样品','样品',10);
    INSERT INTO semantic_object_tags VALUES ('document','owner','owner',NULL,'tag',11);
    INSERT INTO semantic_object_values VALUES ('document','owner','owner',NULL,2,jsonb('{"retired":"原值"}'),12),
      ('conversation','owner',NULL,'owner',1,jsonb('{}'),13);
    INSERT INTO semantic_object_versions VALUES ('document','owner','owner',NULL,1,'["tag"]',jsonb('{}'),11),
      ('document','owner','owner',NULL,2,'["tag"]',jsonb('{"retired":"原值"}'),12)`);
  return db;
}

it('搬入同 ID 文档与对话的标签、历史和已移出字段，原始 BLOB 可核对，清空文档不会影响对话', () => {
  const db = previous();
  const columns = ['object_kind,object_id,document_id,conversation_id,tag_id,created_at',
    'object_kind,object_id,document_id,conversation_id,revision,property_values,updated_at',
    'object_kind,object_id,document_id,conversation_id,revision,tag_ids_json,property_values,recorded_at'];
  const tables = ['semantic_object_tags', 'semantic_object_values', 'semantic_object_versions'];
  const read = (table: string, index: number) => db.prepare(`SELECT ${columns[index]} FROM ${table} ORDER BY 1,2,5`).all();
  const before = tables.map(read);
  db.transaction(() => migrateV82ToV83SemanticRecords(db)).immediate();
  for (const sql of SEMANTIC_LAYER_SCHEMAS) db.exec(sql);
  expect(tables.map(read)).toEqual(before);
  expect(tables.map((t, i) => read(`${t}_v82`, i))).toEqual(before);
  for (const [i, table] of tables.entries()) {
    expect(() => db.exec(`UPDATE ${table} SET document_id = NULL WHERE object_kind='document'`)).toThrow(/CHECK/);
    expect(() => db.exec(`UPDATE ${table} SET object_kind='record', document_id=NULL WHERE object_kind='document'`)).toThrow(/CHECK/);
    expect(read(table, i)).toEqual(before[i]);
  }
  db.exec("DELETE FROM workspace_nodes WHERE id='owner'");
  expect(read(tables[1], 1)).toEqual(before[1].slice(0, 1));
  expect(db.pragma('foreign_key_check')).toEqual([]);
});

it('遇到旧库放行的空外键时连同已搬的表一起回滚，留下原行供核查', () => {
  const db = previous();
  db.exec("UPDATE semantic_object_values SET conversation_id=NULL WHERE object_kind='conversation'");
  expect(() => db.transaction(() => migrateV82ToV83SemanticRecords(db)).immediate()).toThrow(/semantic_object_values conversation\/owner/);
  expect(db.prepare('SELECT count(*) AS n FROM semantic_object_tags_v82').get()).toEqual({ n: 0 });
  expect(db.prepare('SELECT tag_id FROM semantic_object_tags').all()).toEqual([{ tag_id: 'tag' }]);
  expect(db.prepare("SELECT conversation_id FROM semantic_object_values WHERE object_kind='conversation'").get()).toEqual({ conversation_id: null });
});

it('磁盘空间不足时保留原始历史，释放空间后可以重新升级', () => {
  const dir = fs.mkdtempSync(join(process.cwd(), '.tmp_semantic_upgrade_'));
  try {
    const db = previous(join(dir, 'workspace.sqlite'));
    const space = fs.statfsSync(db.name);
    const disk = vi.spyOn(fs, 'statfsSync').mockReturnValue({ ...space, bavail: 0 });
    try {
      expect(() => db.transaction(() => migrateV82ToV83SemanticRecords(db)).immediate()).toThrow(/磁盘空间不足/);
      expect(db.prepare('SELECT revision FROM semantic_object_versions ORDER BY revision').all()).toEqual([{ revision: 1 }, { revision: 2 }]);
    } finally { disk.mockRestore(); }
    db.transaction(() => migrateV82ToV83SemanticRecords(db)).immediate();
    expect(db.prepare('SELECT revision FROM semantic_object_versions_v82 ORDER BY revision').all()).toEqual([{ revision: 1 }, { revision: 2 }]);
  } finally {
    for (const db of databases.splice(0)) db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

it('确无所属文档或对话的孤行按原主键和原始字节隔离，其他内容继续可用', () => {
  const db = previous();
  db.exec(`INSERT INTO semantic_object_tags VALUES ('document','gone',NULL,NULL,'tag',7);
    INSERT INTO semantic_object_values VALUES ('conversation','gone',NULL,NULL,9,jsonb('{"note":"原文"}'),8);
    INSERT INTO semantic_object_versions VALUES ('document','gone',NULL,NULL,2,'["tag"]',X'00EF',10)`);
  const bytes = db.prepare("SELECT property_values FROM semantic_object_values WHERE object_id='gone'").get();
  // 最后一张表里的活动对象仍能读出旧快照；前面表已隔离的行也必须随整步回滚。
  db.exec("UPDATE semantic_object_versions SET document_id=NULL WHERE object_id='owner' AND revision=2");
  const upgrade = db.transaction(()=>migrateV82ToV83SemanticRecords(db)).immediate;
  expect(upgrade).toThrow(/semantic_object_versions document\/owner/);
  expect(db.prepare('SELECT * FROM semantic_v82_quarantine').all()).toEqual([]);
  expect(db.prepare("SELECT tag_id FROM semantic_object_tags WHERE object_id='gone'").get()).toEqual({tag_id:'tag'});
  db.exec("UPDATE semantic_object_versions SET document_id='owner' WHERE object_id='owner' AND revision=2");
  upgrade();
  for (const sql of SEMANTIC_LAYER_SCHEMAS) db.exec(sql);
  expect(db.prepare('SELECT source_table,object_kind,object_id,entry_key FROM semantic_v82_quarantine ORDER BY source_table').all()).toEqual([
    {source_table:'semantic_object_tags',object_kind:'document',object_id:'gone',entry_key:'tag'},
    {source_table:'semantic_object_values',object_kind:'conversation',object_id:'gone',entry_key:''},
    {source_table:'semantic_object_versions',object_kind:'document',object_id:'gone',entry_key:'2'},
  ]);
  expect(db.prepare("SELECT property_values FROM semantic_v82_quarantine WHERE source_table='semantic_object_values'").get()).toEqual(bytes);
  expect(db.prepare("SELECT hex(property_values) AS raw,tag_ids_json,recorded_at FROM semantic_v82_quarantine WHERE entry_key='2'").get()).toEqual({raw:'00EF',tag_ids_json:'["tag"]',recorded_at:10});
  expect(db.prepare("SELECT count(*) AS total FROM semantic_object_values WHERE object_id='owner'").get()).toEqual({total:2});
  expect(db.prepare("SELECT count(*) AS total FROM semantic_object_versions WHERE object_id='gone'").get()).toEqual({total:0});
  db.exec("DELETE FROM semantic_tags WHERE id='tag'");
  expect(db.prepare("SELECT tag_id,created_at FROM semantic_v82_quarantine WHERE entry_key='tag'").get()).toEqual({tag_id:'tag',created_at:7});
  expect(db.pragma('foreign_key_check')).toEqual([]);
});

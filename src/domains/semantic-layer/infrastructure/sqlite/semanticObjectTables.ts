/** 标签、当前值、快照共用对象归属；单列外键才能在各 owner 清空对象时由 SQLite 级联删除。 */
const identity = `object_kind TEXT NOT NULL, object_id TEXT NOT NULL,
  document_id TEXT REFERENCES workspace_nodes(id) ON DELETE CASCADE,
  conversation_id TEXT REFERENCES conversations(conversation_id) ON DELETE CASCADE`;
const legacyCheck = `CHECK ((object_kind = 'document' AND document_id = object_id AND conversation_id IS NULL)
  OR (object_kind = 'conversation' AND conversation_id = object_id AND document_id IS NULL))`;
const kinds = ['document', 'conversation', 'record'] as const;
// SQLite 允许 CHECK 结果为 NULL，所以每个分支先要求所选外键存在，再比较身份。
const check = `CHECK (${kinds.map(kind => `(${[
  `object_kind = '${kind}'`, `${kind}_id IS NOT NULL`, `${kind}_id = object_id`,
  ...kinds.filter(other => other !== kind).map(other => `${other}_id IS NULL`),
].join(' AND ')})`).join(' OR ')})`;

const contents = {
  tags: { fields: 'tag_id TEXT NOT NULL REFERENCES semantic_tags(id) ON DELETE CASCADE, created_at INTEGER NOT NULL', key: ', tag_id' },
  values: { fields: 'revision INTEGER NOT NULL, property_values BLOB NOT NULL, updated_at INTEGER NOT NULL', key: '' },
  versions: { fields: 'revision INTEGER NOT NULL, tag_ids_json TEXT NOT NULL, property_values BLOB NOT NULL, recorded_at INTEGER NOT NULL', key: ', revision' },
};

export const semanticObjectTables = Object.entries(contents).map(([suffix, { fields, key }]) => {
  const table = `semantic_object_${suffix}`;
  const archive = `${table}_v82`;
  const primary = `PRIMARY KEY (object_kind, object_id${key})`;
  const indexes = (name: string, identities: readonly string[]) => identities.map(kind =>
    `CREATE INDEX IF NOT EXISTS idx_${name}_${kind} ON ${name}(${kind}_id) WHERE ${kind}_id IS NOT NULL`);
  return {
    table, archive,
    quarantineKey: suffix === 'tags' ? 'tag_id' : suffix === 'versions' ? 'CAST(revision AS TEXT)' : "''",
    quarantineColumns: suffix === 'tags' ? 'tag_id, created_at' : suffix === 'values' ? 'revision, property_values, updated_at' : 'revision, tag_ids_json, property_values, recorded_at',
    currentSchema: `CREATE TABLE IF NOT EXISTS ${table} (${identity},
      record_id TEXT REFERENCES semantic_records(id) ON DELETE CASCADE, ${fields}${suffix === 'versions' ? ', retype_token TEXT' : ''}, ${check}, ${primary}) WITHOUT ROWID`,
    // 原表在本次升级后留存一个版本。新库同形但为空，运行时只有一套读写入口。
    archiveSchema: `CREATE TABLE IF NOT EXISTS ${archive} (${identity}, ${fields}, ${legacyCheck}, ${primary}) WITHOUT ROWID`,
    indexes: [...indexes(table, kinds), ...indexes(archive, ['document', 'conversation'])],
  };
});

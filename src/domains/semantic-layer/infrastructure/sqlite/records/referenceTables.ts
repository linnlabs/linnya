const source = `source_kind TEXT NOT NULL, source_id TEXT NOT NULL,
  document_id TEXT REFERENCES workspace_nodes(id) ON DELETE CASCADE,
  record_id TEXT REFERENCES semantic_records(id) ON DELETE CASCADE,
  field_id TEXT NOT NULL REFERENCES semantic_properties(id) ON DELETE CASCADE, ord INTEGER NOT NULL`;
const sourceCheck = `CHECK ((source_kind='document' AND document_id IS NOT NULL AND document_id = source_id AND record_id IS NULL)
  OR (source_kind='record' AND record_id IS NOT NULL AND record_id = source_id AND document_id IS NULL))`;
const sourceKey = 'PRIMARY KEY(source_kind,source_id,field_id,ord)';

export const referenceTables = [
  // 目标身份独立于活动对象，物理清空后仍能按同一种类和 ID 恢复历史边。
  `CREATE TABLE IF NOT EXISTS semantic_relation_targets (kind TEXT NOT NULL CHECK(kind IN ('record','document')),
    id TEXT NOT NULL, PRIMARY KEY(kind,id)) WITHOUT ROWID`,
  `CREATE TABLE IF NOT EXISTS semantic_relations (${source}, target_kind TEXT NOT NULL,target_id TEXT NOT NULL,
    FOREIGN KEY(target_kind,target_id) REFERENCES semantic_relation_targets(kind,id), ${sourceCheck}, ${sourceKey}) WITHOUT ROWID`,
  `CREATE INDEX IF NOT EXISTS idx_semantic_relation_target ON semantic_relations(target_kind,target_id,field_id,source_kind,source_id)`,
  `CREATE TRIGGER IF NOT EXISTS semantic_release_target AFTER DELETE ON semantic_relations BEGIN
    DELETE FROM semantic_relation_targets WHERE kind=OLD.target_kind AND id=OLD.target_id AND NOT EXISTS
      (SELECT 1 FROM semantic_relations WHERE target_kind=OLD.target_kind AND target_id=OLD.target_id); END`,
  `CREATE TABLE IF NOT EXISTS semantic_asset_refs (${source}, asset_id TEXT NOT NULL, selected INTEGER NOT NULL CHECK(selected IN (0,1)),
    ${sourceCheck}, ${sourceKey}) WITHOUT ROWID`,
  `CREATE INDEX IF NOT EXISTS idx_semantic_asset_backlinks ON semantic_asset_refs(asset_id,source_kind,source_id,field_id)`,
  ...['semantic_relations', 'semantic_asset_refs'].flatMap(table =>
    ['document_id', 'record_id'].map(
      column =>
        `CREATE INDEX IF NOT EXISTS idx_${table}_${column} ON ${table}(${column}) WHERE ${column} IS NOT NULL`
    )
  ),
  `CREATE UNIQUE INDEX IF NOT EXISTS idx_semantic_selected_asset ON semantic_asset_refs(source_kind,source_id,field_id) WHERE selected=1`,
  `CREATE TABLE IF NOT EXISTS semantic_field_metadata (field_id TEXT PRIMARY KEY REFERENCES semantic_properties(id) ON DELETE CASCADE,
    creator_json TEXT NOT NULL, target_tag_id TEXT REFERENCES semantic_tags(id)) WITHOUT ROWID`,
  `CREATE TABLE IF NOT EXISTS semantic_option_creators (field_id TEXT NOT NULL REFERENCES semantic_properties(id) ON DELETE CASCADE,
    option_id TEXT NOT NULL, creator_json TEXT NOT NULL, PRIMARY KEY(field_id,option_id)) WITHOUT ROWID`,
  `CREATE TABLE IF NOT EXISTS semantic_role_bindings (tag_id TEXT NOT NULL REFERENCES semantic_tags(id) ON DELETE CASCADE,
    namespace TEXT NOT NULL, role TEXT NOT NULL, field_id TEXT NOT NULL REFERENCES semantic_properties(id) ON DELETE CASCADE,
    PRIMARY KEY(tag_id,namespace,role)) WITHOUT ROWID`,
  ...['INSERT', 'DELETE', 'UPDATE'].map(
    event => `CREATE TRIGGER IF NOT EXISTS semantic_binding_clock_${event}
    AFTER ${event} ON semantic_role_bindings BEGIN INSERT INTO semantic_record_definition_clock VALUES (1,1)
    ON CONFLICT(id) DO UPDATE SET revision=revision+1; END`
  ),
  `CREATE TABLE IF NOT EXISTS semantic_record_activity (record_id TEXT PRIMARY KEY REFERENCES semantic_records(id) ON DELETE CASCADE,
    claimed_by TEXT, last_activity INTEGER) WITHOUT ROWID`,
  `CREATE INDEX IF NOT EXISTS idx_semantic_record_claimant ON semantic_record_activity(claimed_by) WHERE claimed_by IS NOT NULL`,
  // 原对话即使重新读取了最新版本也要收到收回原因，直到它显式重新领取。
  `CREATE TABLE IF NOT EXISTS semantic_record_revoked_claims (record_id TEXT NOT NULL REFERENCES semantic_records(id) ON DELETE CASCADE,
    conversation_id TEXT NOT NULL, PRIMARY KEY(record_id,conversation_id)) WITHOUT ROWID`,
  `CREATE TABLE IF NOT EXISTS semantic_record_claim_versions (record_id TEXT NOT NULL REFERENCES semantic_records(id) ON DELETE CASCADE,
    revision INTEGER NOT NULL, claimed_by TEXT NOT NULL, PRIMARY KEY(record_id,revision)) WITHOUT ROWID`,
];

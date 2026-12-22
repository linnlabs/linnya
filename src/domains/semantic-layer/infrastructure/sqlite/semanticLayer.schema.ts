import { recordUniqueTables } from './records/recordUniqueTables';
import { documentRecordTagTables } from './records/documentRecordTagTables';
import { containerWriteTimeSchema } from './records/containerWriteTimes';
import { referenceTables } from './records/referenceTables';
import { semanticObjectTables } from './semanticObjectTables';
import { recordTables } from './records/recordTables';

export const SEMANTIC_LAYER_SCHEMAS = [
  `CREATE TABLE IF NOT EXISTS semantic_tags (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    name_key TEXT NOT NULL,
    color TEXT,
    created_at INTEGER NOT NULL,
    deleted_at INTEGER,
    created_by_kind TEXT,
    created_conversation_id TEXT,
    created_agent_id TEXT,
    created_root_agent_id TEXT
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS idx_semantic_tags_name_key
    ON semantic_tags(name_key) WHERE deleted_at IS NULL`,
  `CREATE TABLE IF NOT EXISTS semantic_properties (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    name_key TEXT NOT NULL,
    value_type TEXT NOT NULL,
    options_json TEXT NOT NULL DEFAULT '[]',
    owner_plugin_id TEXT,
    created_at INTEGER NOT NULL,
    deleted_at INTEGER
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS idx_semantic_properties_name_key
    ON semantic_properties(name_key) WHERE deleted_at IS NULL`,
  `CREATE TABLE IF NOT EXISTS semantic_tag_fields (
    tag_id TEXT NOT NULL REFERENCES semantic_tags(id) ON DELETE CASCADE,
    property_id TEXT NOT NULL REFERENCES semantic_properties(id) ON DELETE CASCADE,
    position INTEGER NOT NULL,
    default_json TEXT,
    PRIMARY KEY (tag_id, property_id)
  ) WITHOUT ROWID`,
  ...semanticObjectTables.flatMap(table => [table.archiveSchema, table.currentSchema, ...table.indexes]),
  `CREATE INDEX IF NOT EXISTS idx_semantic_object_tags_tag
    ON semantic_object_tags(tag_id, object_kind, object_id)`,
  `CREATE INDEX IF NOT EXISTS idx_semantic_object_tags_v82_tag
    ON semantic_object_tags_v82(tag_id, object_kind, object_id)`,
  // 隔离行保留原 BLOB，不挂活动标签的外键；以后清空标签或核销归档也不能抹掉待查内容。
  `CREATE TABLE IF NOT EXISTS semantic_v82_quarantine (
    source_table TEXT NOT NULL, object_kind TEXT NOT NULL, object_id TEXT NOT NULL, entry_key TEXT NOT NULL,
    document_id TEXT, conversation_id TEXT, tag_id TEXT, revision INTEGER, tag_ids_json TEXT,
    property_values BLOB, created_at INTEGER, updated_at INTEGER, recorded_at INTEGER,
    PRIMARY KEY(source_table,object_kind,object_id,entry_key)
  ) WITHOUT ROWID`,
  `CREATE TABLE IF NOT EXISTS semantic_retype_publications(token TEXT PRIMARY KEY, state TEXT NOT NULL CHECK(state IN ('preparing','publishing','published','abandoned'))) WITHOUT ROWID`,
  'CREATE INDEX IF NOT EXISTS idx_semantic_versions_retype ON semantic_object_versions(retype_token) WHERE retype_token IS NOT NULL',
  `CREATE TABLE IF NOT EXISTS semantic_retype_cells (
    token TEXT NOT NULL REFERENCES semantic_retype_publications(token) ON DELETE CASCADE,
    kind TEXT NOT NULL,id TEXT NOT NULL,before_json TEXT NOT NULL,after_json TEXT,
    document_id TEXT REFERENCES workspace_nodes(id) ON DELETE CASCADE,
    conversation_id TEXT REFERENCES conversations(conversation_id) ON DELETE CASCADE,
    record_id TEXT REFERENCES semantic_records(id) ON DELETE CASCADE,
    PRIMARY KEY(token,kind,id)) WITHOUT ROWID`,
  ...['document_id','conversation_id','record_id'].map(column =>
    `CREATE INDEX IF NOT EXISTS idx_semantic_retype_cells_${column} ON semantic_retype_cells(${column}) WHERE ${column} IS NOT NULL`),
  // 写入实际版本时可以取代同一版本号的未发布草稿。已经发布的快照仍由原有唯一键保护。
  `CREATE TRIGGER IF NOT EXISTS semantic_displace_draft_version BEFORE INSERT ON semantic_object_versions BEGIN
    DELETE FROM semantic_object_versions WHERE object_kind=NEW.object_kind AND object_id=NEW.object_id
      AND revision=NEW.revision AND retype_token IS NOT NULL AND NOT EXISTS (SELECT 1 FROM semantic_retype_publications b WHERE b.token=semantic_object_versions.retype_token AND b.state='published');
  END`,
  `CREATE INDEX IF NOT EXISTS idx_semantic_retype_state ON semantic_retype_publications(state)`,
  `CREATE VIEW IF NOT EXISTS semantic_published_versions AS
    SELECT h.object_kind,h.object_id,h.revision,h.tag_ids_json,h.property_values,h.recorded_at FROM semantic_object_versions h
    WHERE h.retype_token IS NULL OR EXISTS(SELECT 1 FROM semantic_retype_publications b WHERE b.token=h.retype_token AND b.state='published')`,
  ...recordTables,
  ...recordUniqueTables,
  `CREATE TABLE IF NOT EXISTS semantic_record_sequences (
  field_id TEXT PRIMARY KEY REFERENCES semantic_properties(id) ON DELETE CASCADE,
  container_id TEXT NOT NULL REFERENCES workspace_nodes(id) ON DELETE CASCADE,
  last_number INTEGER NOT NULL CHECK(last_number >= 0)
) WITHOUT ROWID`,
  'CREATE INDEX IF NOT EXISTS idx_semantic_sequences_container ON semantic_record_sequences(container_id)',
  // 软删除字段保留登记，删列期间照常维护，撤回删列后值是对的。种类由应用层校验，以后加种类不用重建表。
  `CREATE TABLE IF NOT EXISTS semantic_record_system_fields (
  field_id TEXT PRIMARY KEY REFERENCES semantic_properties(id) ON DELETE CASCADE,
  container_id TEXT NOT NULL REFERENCES workspace_nodes(id) ON DELETE CASCADE,
  kind TEXT NOT NULL
) WITHOUT ROWID`,
  'CREATE INDEX IF NOT EXISTS idx_semantic_system_fields_container ON semantic_record_system_fields(container_id)',
  ...referenceTables,
  ...containerWriteTimeSchema,
  ...documentRecordTagTables,
  // 标签与字段本身的改动（改名、合并、删除、改类型、改选项），一批一行，供“最近改动”列出和整批撤回。
  // undo_json 是撤回所需的差量；attachments_json 由调用方附上自己的部分（如保存的筛选改写前的定义）。
  // 对话和运行只记身份文字，不设外键：对话删除后这条改动仍可撤回。
  // root_agent_id 放在最后、semantic_tags.created_root_agent_id 紧跟 created_agent_id：已有库由迁移 ALTER 补在末尾，
  // 新建库的列顺序要与之一致。
  `CREATE TABLE IF NOT EXISTS semantic_schema_changes (
    id TEXT PRIMARY KEY,
    kind TEXT NOT NULL,
    summary_json TEXT NOT NULL,
    undo_json TEXT NOT NULL,
    attachments_json TEXT NOT NULL DEFAULT '{}',
    actor_kind TEXT NOT NULL,
    conversation_id TEXT,
    run_id TEXT,
    agent_id TEXT,
    created_at INTEGER NOT NULL,
    undone_at INTEGER,
    root_agent_id TEXT
  )`,
  `CREATE INDEX IF NOT EXISTS idx_semantic_schema_changes_created
    ON semantic_schema_changes(created_at)`,
] as const;

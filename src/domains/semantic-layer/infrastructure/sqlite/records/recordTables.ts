/** 容器是已经由 Host 确认能力的文档。项目归属仍从文档读，移动项目时不用同步第二份归属。 */
export const recordTables = [
  `CREATE TABLE IF NOT EXISTS semantic_record_containers (
    id TEXT PRIMARY KEY NOT NULL REFERENCES workspace_nodes(id) ON DELETE CASCADE,
    data_revision INTEGER NOT NULL DEFAULT 0, order_revision INTEGER NOT NULL DEFAULT 0
  ) WITHOUT ROWID`,
  `CREATE TABLE IF NOT EXISTS semantic_records (
    id TEXT PRIMARY KEY NOT NULL,
    container_id TEXT NOT NULL REFERENCES semantic_record_containers(id) ON DELETE CASCADE,
    position_key TEXT NOT NULL CHECK(length(position_key) > 0), deleted_at INTEGER,
    changed_revision INTEGER NOT NULL DEFAULT 0
  ) WITHOUT ROWID`,
  `CREATE TABLE IF NOT EXISTS semantic_purge_history_objects (
    operation TEXT NOT NULL,project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    kind TEXT NOT NULL,id TEXT NOT NULL, PRIMARY KEY(operation,kind,id)) WITHOUT ROWID`,
  `CREATE INDEX IF NOT EXISTS idx_semantic_purge_history_project ON semantic_purge_history_objects(project_id)`,
  `CREATE TABLE IF NOT EXISTS semantic_purge_records (
    record_id TEXT PRIMARY KEY REFERENCES semantic_records(id) ON DELETE CASCADE, operation TEXT NOT NULL
  ) WITHOUT ROWID`,
  `CREATE INDEX IF NOT EXISTS idx_semantic_purge_records ON semantic_purge_records(operation,record_id)`,
  `CREATE INDEX IF NOT EXISTS idx_semantic_explicit_trash ON semantic_records(deleted_at DESC,id,container_id) WHERE deleted_at IS NOT NULL`,
  `CREATE TABLE IF NOT EXISTS semantic_record_position_jobs (
    container_id TEXT PRIMARY KEY REFERENCES semantic_record_containers(id) ON DELETE CASCADE
  ) WITHOUT ROWID`,
  `CREATE TABLE IF NOT EXISTS semantic_record_cell_sources (
    record_id TEXT NOT NULL REFERENCES semantic_records(id) ON DELETE CASCADE,
    field_id TEXT NOT NULL REFERENCES semantic_properties(id) ON DELETE CASCADE, source_json TEXT NOT NULL,
    PRIMARY KEY(record_id, field_id)
  ) WITHOUT ROWID`,
  `CREATE TABLE IF NOT EXISTS semantic_record_receipts (
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, actor_key TEXT NOT NULL, intent TEXT NOT NULL,
    request_hash TEXT NOT NULL, result_json TEXT NOT NULL, PRIMARY KEY(project_id,actor_key,intent)
  ) WITHOUT ROWID`,
  `CREATE INDEX IF NOT EXISTS idx_semantic_records_window ON semantic_records(container_id, deleted_at, position_key, id)`,
  `CREATE INDEX IF NOT EXISTS idx_semantic_records_changed ON semantic_records(container_id, changed_revision)`,
  `CREATE TRIGGER IF NOT EXISTS semantic_record_removed AFTER DELETE ON semantic_records BEGIN
    UPDATE semantic_record_containers SET data_revision=data_revision+1, order_revision=order_revision+1 WHERE id=OLD.container_id;
  END`,
  `CREATE TRIGGER IF NOT EXISTS semantic_record_trash_clock AFTER UPDATE OF deleted_at ON semantic_records
    WHEN OLD.deleted_at IS NOT NEW.deleted_at BEGIN
      UPDATE semantic_record_containers SET data_revision=data_revision+1 WHERE id=NEW.container_id;
      UPDATE semantic_records SET changed_revision=(SELECT data_revision FROM semantic_record_containers WHERE id=NEW.container_id) WHERE id=NEW.id;
    END`,
  // 定义是工作区级；删字段、改选项和改标签字段都会改变记录查询的含义。
  `CREATE TABLE IF NOT EXISTS semantic_record_definition_clock (
    id INTEGER PRIMARY KEY CHECK(id = 1), revision INTEGER NOT NULL
  )`,
  ...['semantic_tags', 'semantic_tag_fields', 'semantic_properties'].flatMap(table =>
    ['INSERT', 'UPDATE', 'DELETE'].map(event => `CREATE TRIGGER IF NOT EXISTS ${table}_record_clock_${event}
      AFTER ${event} ON ${table} BEGIN
        INSERT INTO semantic_record_definition_clock VALUES (1, 1) ON CONFLICT(id) DO UPDATE SET revision = revision + 1;
      END`)),
  ...['INSERT', 'UPDATE'].map(event => `CREATE TRIGGER IF NOT EXISTS semantic_record_content_${event}
    AFTER ${event} ON semantic_object_values WHEN NEW.object_kind = 'record' AND NOT EXISTS(SELECT 1 FROM semantic_retype_publications WHERE state='publishing') BEGIN
      UPDATE semantic_record_containers SET data_revision = data_revision + 1
      WHERE id = (SELECT container_id FROM semantic_records WHERE id = NEW.record_id);
      UPDATE semantic_records SET changed_revision=(SELECT data_revision FROM semantic_record_containers WHERE id=semantic_records.container_id)
      WHERE id=NEW.record_id;
    END`),
];

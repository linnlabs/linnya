/** 同一字段可由多个容器复用，约束归容器；空容器还没有 semantic_record_containers 行。 */
export const recordUniqueTables = [
  `CREATE TABLE IF NOT EXISTS semantic_record_unique_rules (
    container_id TEXT NOT NULL REFERENCES workspace_nodes(id) ON DELETE CASCADE,
    field_id TEXT NOT NULL REFERENCES semantic_properties(id) ON DELETE CASCADE,
    ignore_case INTEGER NOT NULL CHECK(ignore_case IN (0,1)),
    PRIMARY KEY(container_id,field_id)
  ) WITHOUT ROWID`,
  'CREATE INDEX IF NOT EXISTS idx_semantic_unique_field ON semantic_record_unique_rules(field_id)',
  `CREATE TABLE IF NOT EXISTS semantic_record_unique_keys (
    container_id TEXT NOT NULL, field_id TEXT NOT NULL, value_key TEXT NOT NULL,
    record_id TEXT NOT NULL REFERENCES semantic_records(id) ON DELETE CASCADE,
    PRIMARY KEY(container_id,field_id,value_key), UNIQUE(record_id,field_id),
    FOREIGN KEY(container_id,field_id) REFERENCES semantic_record_unique_rules(container_id,field_id) ON DELETE CASCADE
  ) WITHOUT ROWID`,
];

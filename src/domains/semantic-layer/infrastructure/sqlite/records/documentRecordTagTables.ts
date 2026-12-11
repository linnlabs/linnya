export const documentRecordReleaseTriggers =
  // 标签也可能显式挂在别的对象上。清空所属文档时只退役没有外部使用者的标签，避免隐藏他处的字段。
  [
    ['semantic_release_container_tag', 'semantic_record_container_tags'],
    ['semantic_release_layout_tag', 'semantic_record_layout_copies'],
  ].map(
    ([name, table]) =>
      `CREATE TRIGGER IF NOT EXISTS ${name} AFTER DELETE ON ${table} BEGIN
    UPDATE semantic_tags SET deleted_at=CAST(unixepoch('subsec')*1000 AS INTEGER) WHERE id=OLD.tag_id
      AND NOT EXISTS (SELECT 1 FROM semantic_field_metadata m
        JOIN semantic_properties p ON p.id=m.field_id AND p.deleted_at IS NULL AND p.value_type='object_refs'
        JOIN semantic_tag_fields f ON f.property_id=m.field_id AND f.tag_id<>OLD.tag_id
        JOIN semantic_tags t ON t.id=f.tag_id AND t.deleted_at IS NULL WHERE m.target_tag_id=OLD.tag_id)
      AND NOT EXISTS (SELECT 1 FROM semantic_object_tags t WHERE t.tag_id=OLD.tag_id AND (
        t.object_kind='conversation' OR (t.object_kind='document' AND t.document_id<>OLD.container_id) OR
        (t.object_kind='record' AND EXISTS(SELECT 1 FROM semantic_records r WHERE r.id=t.record_id AND r.container_id<>OLD.container_id))));
    DELETE FROM semantic_tag_fields WHERE tag_id=OLD.tag_id AND EXISTS(SELECT 1 FROM semantic_tags t WHERE t.id=OLD.tag_id AND t.deleted_at IS NOT NULL);
    DELETE FROM semantic_role_bindings WHERE tag_id=OLD.tag_id AND EXISTS(SELECT 1 FROM semantic_tags t WHERE t.id=OLD.tag_id AND t.deleted_at IS NOT NULL);
  END`
  );

export const documentRecordTagTables = [
  `CREATE TABLE IF NOT EXISTS semantic_record_container_tags (
    container_id TEXT PRIMARY KEY REFERENCES workspace_nodes(id) ON DELETE CASCADE,
    tag_id TEXT NOT NULL UNIQUE REFERENCES semantic_tags(id)
  ) WITHOUT ROWID`,
  // 其他布局标签按源标签逐个复制，保留各自的字段、默认值和行成员关系。
  `CREATE TABLE IF NOT EXISTS semantic_record_layout_copies (
    container_id TEXT NOT NULL REFERENCES workspace_nodes(id) ON DELETE CASCADE,
    layout_id TEXT NOT NULL, tag_id TEXT NOT NULL REFERENCES semantic_tags(id),
    PRIMARY KEY(container_id,layout_id)
  ) WITHOUT ROWID`,
  `CREATE INDEX IF NOT EXISTS idx_semantic_record_copy_tag ON semantic_record_layout_copies(tag_id)`,
  ...documentRecordReleaseTriggers,
];

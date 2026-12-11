import type { PluginMigrationDefinition } from '@plugin/backend/pluginMigration';

export const agentReviewMigration: PluginMigrationDefinition = {
  version: 9,
  description: 'Agent change review groups',
  up(db) {
    // 表被移入回收站时仍可恢复审阅。永久清除正文时同步释放审阅状态。
    db.exec(`CREATE TABLE base_agent_review_groups (
      node_id TEXT NOT NULL REFERENCES base_documents(node_id) ON DELETE CASCADE,
      group_id TEXT NOT NULL,
      source_key TEXT NOT NULL,
      record_json TEXT NOT NULL,
      PRIMARY KEY (node_id, group_id),
      UNIQUE (node_id, source_key)
    )`);
  },
};

export const agentReviewRecordsMigration: PluginMigrationDefinition = {
  version: 10,
  description: 'Store review records independently',
  up(db) {
    db.exec(`CREATE TABLE base_agent_review_records (
      node_id TEXT NOT NULL, group_id TEXT NOT NULL, row_id TEXT NOT NULL, record_json TEXT NOT NULL,
      PRIMARY KEY (node_id, group_id, row_id),
      FOREIGN KEY (node_id, group_id) REFERENCES base_agent_review_groups(node_id, group_id) ON DELETE CASCADE
    ) WITHOUT ROWID;
    INSERT INTO base_agent_review_records
    SELECT g.node_id, g.group_id, json_extract(r.value,'$.rowId'), r.value
    FROM base_agent_review_groups g, json_each(g.record_json,'$.records') r;
    UPDATE base_agent_review_groups SET record_json=json_remove(record_json,'$.records');`);
    for (const column of ['added', 'updated', 'deleted', 'cells'])
      db.exec(`ALTER TABLE base_agent_review_groups ADD COLUMN ${column} INTEGER NOT NULL DEFAULT 0`);
    const changes = (ref: 'OLD' | 'NEW', sign: '+' | '-') => `
      UPDATE base_agent_review_groups SET
        added=added${sign}(json_extract(${ref}.record_json,'$.kind')='added'),
        updated=updated${sign}(json_extract(${ref}.record_json,'$.kind')='updated'),
        deleted=deleted${sign}(json_extract(${ref}.record_json,'$.kind')='deleted'),
        cells=cells${sign}json_array_length(${ref}.record_json,'$.cells')
      WHERE node_id=${ref}.node_id AND group_id=${ref}.group_id;`;
    db.exec(`CREATE TRIGGER base_review_insert AFTER INSERT ON base_agent_review_records BEGIN
      ${changes('NEW','+')} END;
      CREATE TRIGGER base_review_delete AFTER DELETE ON base_agent_review_records BEGIN
      ${changes('OLD','-')} END;
      CREATE TRIGGER base_review_update AFTER UPDATE ON base_agent_review_records BEGIN
      ${changes('OLD','-')} ${changes('NEW','+')} END;
      UPDATE base_agent_review_groups SET (added,updated,deleted,cells) = (
        SELECT coalesce(sum(json_extract(r.record_json,'$.kind')='added'),0),
          coalesce(sum(json_extract(r.record_json,'$.kind')='updated'),0),
          coalesce(sum(json_extract(r.record_json,'$.kind')='deleted'),0),
          coalesce(sum(json_array_length(r.record_json,'$.cells')),0)
        FROM base_agent_review_records r WHERE r.node_id=base_agent_review_groups.node_id
          AND r.group_id=base_agent_review_groups.group_id
      );`);
  },
};

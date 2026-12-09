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

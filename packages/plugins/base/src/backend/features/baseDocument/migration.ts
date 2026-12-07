import type { PluginMigrationDefinition } from '@plugin/backend/pluginMigration';

export const baseDocumentMigration: PluginMigrationDefinition = {
  version: 1,
  description: 'Base document content',
  up(db) {
    // 工作区软删除节点时保留正文；只有节点真正清除时才级联删除。
    db.exec(`CREATE TABLE base_documents (
      node_id TEXT PRIMARY KEY REFERENCES workspace_nodes(id) ON DELETE CASCADE,
      content_json TEXT NOT NULL
    )`);
  },
};

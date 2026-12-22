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

export const baseColumnChangeMigration: PluginMigrationDefinition = {
  version: 2,
  description: 'Column change receipts',
  up(db) {
    // 凭据归发起操作的表。复制文档可以读取同一字段，但不能代原表撤回其批次。
    db.exec(`CREATE TABLE base_column_changes (
      change_id TEXT PRIMARY KEY,
      node_id TEXT NOT NULL REFERENCES base_documents(node_id) ON DELETE CASCADE,
      field_id TEXT NOT NULL, tag_id TEXT NOT NULL, local_only INTEGER NOT NULL,
      before_style TEXT, after_style TEXT
    );
    CREATE TABLE base_field_display (field_id TEXT PRIMARY KEY, display_json TEXT NOT NULL)`);
  },
};

export const columnDuplicationMigration: PluginMigrationDefinition = {
  version: 8,
  description: 'Column duplication receipts',
  up(db) {
    db.exec('ALTER TABLE base_column_changes ADD COLUMN is_duplicate INTEGER NOT NULL DEFAULT 0');
  },
};

export const columnGenerationUndoMigration: PluginMigrationDefinition = {
  version: 11,
  description: 'Retain generation settings for explicit column conversion undo',
  up(db) {
    db.exec('ALTER TABLE base_column_changes ADD COLUMN before_generation TEXT');
  },
};

export const columnFormatUndoMigration: PluginMigrationDefinition = {
  version: 15,
  description: 'Retain the column format for explicit column conversion undo',
  up(db) {
    // 升级前的凭据没有这份记录，留空表示按原来的方式撤回，不用当前布局去猜当时的格式。
    db.exec('ALTER TABLE base_column_changes ADD COLUMN before_format TEXT');
  },
};

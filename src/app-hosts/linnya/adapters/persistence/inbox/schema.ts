import type { ISchemaProvider } from '../../../../../shared/database/schema-provider';

// 外部标识只在同一账号及来源内有意义。序号专供稳定翻页，不依赖发送方时间。
export const inboxSchema: ISchemaProvider = {
  name: 'project-inbox',
  getSchema: () => [
    `CREATE TABLE IF NOT EXISTS project_inbox_settings (
      project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
      muted INTEGER NOT NULL DEFAULT 0 CHECK(muted IN (0,1)),
      conversation_id TEXT REFERENCES conversations(conversation_id) ON DELETE SET NULL
    )`,
    `CREATE TABLE IF NOT EXISTS project_inbox (
      ordinal INTEGER PRIMARY KEY,
      id TEXT NOT NULL UNIQUE,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      source TEXT NOT NULL, account TEXT NOT NULL, external_id TEXT NOT NULL,
      direction TEXT NOT NULL CHECK(direction IN ('incoming','outgoing')),
      title TEXT NOT NULL, sender TEXT, summary TEXT, url TEXT,
      occurred_at INTEGER NOT NULL, received_at INTEGER NOT NULL, read_at INTEGER, handled_at INTEGER,
      conversation_id TEXT REFERENCES conversations(conversation_id) ON DELETE SET NULL,
      event_id TEXT UNIQUE, delivered_at INTEGER,
      UNIQUE(project_id, source, account, external_id)
    )`,
    'CREATE INDEX IF NOT EXISTS idx_inbox_received ON project_inbox(received_at, ordinal)',
    'CREATE INDEX IF NOT EXISTS idx_inbox_handled ON project_inbox(handled_at, ordinal) WHERE handled_at IS NOT NULL',
    'CREATE INDEX IF NOT EXISTS idx_inbox_project ON project_inbox(project_id, ordinal)',
    'CREATE INDEX IF NOT EXISTS idx_inbox_pending ON project_inbox(project_id, handled_at, read_at)',
    'CREATE INDEX IF NOT EXISTS idx_inbox_delivery ON project_inbox(conversation_id, ordinal) WHERE delivered_at IS NULL AND conversation_id IS NOT NULL',
  ],
};

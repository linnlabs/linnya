import type { PluginMigrationDefinition } from '@plugin/backend/pluginMigration';

export const ingestMigration: PluginMigrationDefinition = {
  version: 16,
  description: 'Table ingestion rules and batch receipts',
  up(db) {
    db.exec(`CREATE TABLE IF NOT EXISTS base_ingest_rules (
      table_id TEXT NOT NULL REFERENCES base_documents(node_id) ON DELETE CASCADE,
      rule_id TEXT NOT NULL,
      name TEXT NOT NULL,
      source_id TEXT NOT NULL,
      source_label TEXT,
      mode TEXT NOT NULL,
      status TEXT NOT NULL,
      revision INTEGER NOT NULL,
      match_field_id TEXT,
      writable_field_ids_json TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      PRIMARY KEY (table_id, rule_id)
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_base_ingest_rules_active_name
      ON base_ingest_rules (table_id, name) WHERE status != 'unbound';
    CREATE INDEX IF NOT EXISTS idx_base_ingest_rules_source
      ON base_ingest_rules (table_id, source_id);
    CREATE TABLE IF NOT EXISTS base_ingest_column_locks (
      table_id TEXT NOT NULL REFERENCES base_documents(node_id) ON DELETE CASCADE,
      field_id TEXT NOT NULL,
      source_id TEXT NOT NULL,
      locked INTEGER NOT NULL DEFAULT 1,
      updated_at INTEGER NOT NULL,
      PRIMARY KEY (table_id, field_id)
    );
    CREATE INDEX IF NOT EXISTS idx_base_ingest_column_locks_source
      ON base_ingest_column_locks (table_id, source_id);
    CREATE TABLE IF NOT EXISTS base_ingest_batches (
      table_id TEXT NOT NULL REFERENCES base_documents(node_id) ON DELETE CASCADE,
      source_id TEXT NOT NULL,
      rule_id TEXT NOT NULL,
      batch_id TEXT NOT NULL,
      digest TEXT NOT NULL,
      receipt_json TEXT NOT NULL,
      committed_at INTEGER NOT NULL,
      PRIMARY KEY (table_id, source_id, rule_id, batch_id)
    );
    CREATE INDEX IF NOT EXISTS idx_base_ingest_batches_table_time
      ON base_ingest_batches (table_id, committed_at DESC)`);
  },
};

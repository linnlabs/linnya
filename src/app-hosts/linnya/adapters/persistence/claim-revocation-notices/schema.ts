export const CLAIM_REVOCATION_NOTICE_SCHEMAS = [
  `CREATE TABLE IF NOT EXISTS conversation_claim_revocation_notices (
    ordinal INTEGER PRIMARY KEY,
    event_id TEXT NOT NULL UNIQUE,
    conversation_id TEXT NOT NULL REFERENCES conversations(conversation_id) ON DELETE CASCADE,
    record_id TEXT NOT NULL,
    record_revision INTEGER NOT NULL,
    notice TEXT NOT NULL,
    stop_run_id TEXT,
    delivered_at INTEGER
  )`,
  `CREATE INDEX IF NOT EXISTS idx_claim_revocation_notices_conversation
    ON conversation_claim_revocation_notices(conversation_id, delivered_at, ordinal)`,
];

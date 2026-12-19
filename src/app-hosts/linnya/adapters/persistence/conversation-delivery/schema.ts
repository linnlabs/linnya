export const CONVERSATION_DELIVERY_SCHEMAS = [
  `CREATE TABLE IF NOT EXISTS conversation_deliveries (
    ordinal INTEGER PRIMARY KEY,
    id TEXT NOT NULL UNIQUE,
    event_id TEXT NOT NULL UNIQUE,
    conversation_id TEXT NOT NULL REFERENCES conversations(conversation_id) ON DELETE CASCADE,
    source TEXT NOT NULL,
    timing TEXT NOT NULL,
    content TEXT NOT NULL,
    summary TEXT NOT NULL,
    state TEXT NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','delivered','cancelled','failed')),
    failure TEXT,
    run_id TEXT,
    delivered_at INTEGER
  )`,
  `CREATE INDEX IF NOT EXISTS idx_conversation_deliveries_pending
    ON conversation_deliveries(state, conversation_id, ordinal)`,
];

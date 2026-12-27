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
  // 派单的上限随派单保存；这里只登记其他由 Agent 代为发出的消息，例如主控答复决策卡。
  `CREATE TABLE IF NOT EXISTS conversation_delivery_ceilings (
    delivery_id TEXT PRIMARY KEY REFERENCES conversation_deliveries(id) ON DELETE CASCADE,
    permission_level TEXT NOT NULL,
    internal_data_access TEXT NOT NULL
  )`,
];

/**
 * 决策卡属于提出它的对话和那次根运行。`run_id` 不加外键：截断与删除由对话事实的写入者显式清理，
 * 不依赖连接级外键开关。转交只记在原卡上，不产生第二行。
 */
export const CONVERSATION_DECISION_SCHEMAS = [
  `CREATE TABLE IF NOT EXISTS conversation_decisions (
    id TEXT PRIMARY KEY,
    conversation_id TEXT NOT NULL REFERENCES conversations(conversation_id) ON DELETE CASCADE,
    run_id TEXT NOT NULL,
    external_sender TEXT,
    created_at INTEGER NOT NULL,
    proposal_json TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open', 'answered', 'withdrawn', 'replaced')),
    closed_run_id TEXT,
    replaced_by TEXT,
    forward_conversation_id TEXT,
    forward_run_id TEXT,
    forward_recommendation TEXT,
    forwarded_at INTEGER,
    answer_json TEXT,
    answer_read_at INTEGER,
    CHECK ((status = 'answered') = (answer_json IS NOT NULL)),
    CHECK ((status = 'replaced') = (replaced_by IS NOT NULL))
  )`,
  'CREATE INDEX IF NOT EXISTS idx_conversation_decisions_conversation ON conversation_decisions(conversation_id, created_at)',
  `CREATE INDEX IF NOT EXISTS idx_conversation_decisions_forward
    ON conversation_decisions(forward_conversation_id) WHERE forward_conversation_id IS NOT NULL`,
  `CREATE INDEX IF NOT EXISTS idx_conversation_decisions_open
    ON conversation_decisions(created_at) WHERE status = 'open'`,
];

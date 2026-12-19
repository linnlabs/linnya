export const CONVERSATION_DELEGATION_SCHEMAS = [
  `CREATE TABLE IF NOT EXISTS conversation_delegations (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    lead_conversation_id TEXT REFERENCES conversations(conversation_id) ON DELETE SET NULL,
    conversation_id TEXT NOT NULL UNIQUE REFERENCES conversations(conversation_id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    agent_id TEXT NOT NULL,
    reserved INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_delegations_lead ON conversation_delegations(lead_conversation_id, created_at)`,
  `CREATE INDEX IF NOT EXISTS idx_delegations_project ON conversation_delegations(project_id)`,
  `CREATE TABLE IF NOT EXISTS conversation_dispatches (
    delivery_id TEXT PRIMARY KEY REFERENCES conversation_deliveries(id) ON DELETE CASCADE,
    delegation_id TEXT NOT NULL REFERENCES conversation_delegations(id) ON DELETE CASCADE,
    request_id TEXT NOT NULL,
    lead_run_id TEXT NOT NULL,
    prompt_digest TEXT NOT NULL,
    kind TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    permission_level TEXT NOT NULL,
    internal_data_access TEXT NOT NULL,
    started_run_id TEXT,
    UNIQUE(delegation_id, request_id)
  )`,
  // 用户的运行也能收到续派消息。只有 Host 另外启动的运行有控制权和唤醒责任。
  `CREATE TABLE IF NOT EXISTS conversation_delegated_runs (
    run_id TEXT PRIMARY KEY REFERENCES runs(id) ON DELETE CASCADE,
    delegation_id TEXT NOT NULL REFERENCES conversation_delegations(id) ON DELETE CASCADE,
    terminal_notified INTEGER NOT NULL DEFAULT 0
  )`,
  `CREATE INDEX IF NOT EXISTS idx_delegated_runs_unsettled ON conversation_delegated_runs(terminal_notified, delegation_id)`,
  `CREATE TABLE IF NOT EXISTS conversation_delegation_wakes (
    delivery_id TEXT PRIMARY KEY REFERENCES conversation_deliveries(id) ON DELETE CASCADE,
    run_id TEXT NOT NULL REFERENCES conversation_delegated_runs(run_id) ON DELETE CASCADE,
    wait_id TEXT
  )`,
  `CREATE INDEX IF NOT EXISTS idx_delegation_wakes_run ON conversation_delegation_wakes(run_id)`,
  // 清理作业可能先删 runs，再删 conversations。撤销还没有交给主控的提醒，保留已送达事实。
  `CREATE TRIGGER IF NOT EXISTS delegation_wake_removed AFTER DELETE ON conversation_delegation_wakes BEGIN
    UPDATE conversation_deliveries SET state='cancelled',failure=NULL WHERE id=old.delivery_id AND state IN ('pending','failed');
  END`,
  `CREATE TRIGGER IF NOT EXISTS delegation_lead_removed AFTER UPDATE OF lead_conversation_id ON conversation_delegations
    WHEN new.lead_conversation_id IS NULL BEGIN
    UPDATE conversation_deliveries SET state='cancelled',failure=NULL WHERE state IN ('pending','failed') AND id IN
      (SELECT delivery_id FROM conversation_dispatches WHERE delegation_id=new.id AND started_run_id IS NULL);
  END`,
];

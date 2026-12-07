/** 同批删除的身份用于恢复子树；旧库只有时间戳，不能按同一毫秒猜测删除批次。 */
export const workspaceTrashSchemas = [
  `CREATE TABLE IF NOT EXISTS workspace_node_trash (
    node_id TEXT PRIMARY KEY REFERENCES workspace_nodes(id) ON DELETE CASCADE,
    batch_id TEXT NOT NULL, actor_json TEXT NOT NULL
  ) WITHOUT ROWID`,
  `CREATE INDEX IF NOT EXISTS idx_workspace_trash_page ON workspace_nodes(project_id,deleted_at DESC,id) WHERE deleted_at IS NOT NULL`,
];

/** 同批删除的身份用于恢复子树；旧库只有时间戳，不能按同一毫秒猜测删除批次。 */
export const workspaceTrashSchemas = [
  `CREATE TABLE IF NOT EXISTS workspace_node_trash (
    node_id TEXT PRIMARY KEY REFERENCES workspace_nodes(id) ON DELETE CASCADE,
    batch_id TEXT NOT NULL, actor_json TEXT NOT NULL
  ) WITHOUT ROWID`,
  `CREATE TABLE IF NOT EXISTS workspace_purge_nodes (
    node_id TEXT PRIMARY KEY REFERENCES workspace_nodes(id) ON DELETE CASCADE, operation TEXT NOT NULL,
    depth INTEGER NOT NULL) WITHOUT ROWID`,
  `CREATE TABLE IF NOT EXISTS workspace_purge_locations (
    node_id TEXT PRIMARY KEY REFERENCES workspace_nodes(id) ON DELETE CASCADE, operation TEXT NOT NULL) WITHOUT ROWID`,
  `CREATE INDEX IF NOT EXISTS idx_workspace_purge_location ON workspace_purge_locations(operation)`,
  // 转移项目会包含已删除的后代；确认后不能把清单中的节点或记录的容器转到其他项目。
  `CREATE TRIGGER IF NOT EXISTS workspace_purge_transfer_guard BEFORE UPDATE OF project_id ON workspace_nodes
    WHEN OLD.project_id IS NOT NEW.project_id AND (EXISTS(SELECT 1 FROM workspace_purge_nodes WHERE node_id=OLD.id)
      OR EXISTS(SELECT 1 FROM workspace_purge_locations WHERE node_id=OLD.id))
    BEGIN SELECT RAISE(ABORT,'Project trash purge in progress'); END`,
  ...['INSERT', 'UPDATE OF parent_id'].map(
    (
      event,
      index
    ) => `CREATE TRIGGER IF NOT EXISTS workspace_purge_parent_guard_${index} BEFORE ${event} ON workspace_nodes
    WHEN EXISTS(SELECT 1 FROM workspace_purge_nodes WHERE node_id=NEW.parent_id)
    BEGIN SELECT RAISE(ABORT,'Project trash purge in progress'); END`
  ),
  `CREATE INDEX IF NOT EXISTS idx_workspace_purge_depth ON workspace_purge_nodes(operation, depth DESC,node_id)`,
  `CREATE INDEX IF NOT EXISTS idx_workspace_trash_page ON workspace_nodes(project_id,deleted_at DESC,id) WHERE deleted_at IS NOT NULL`,
];

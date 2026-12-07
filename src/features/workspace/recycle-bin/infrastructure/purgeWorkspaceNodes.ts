import { invalidateWorkspaceVfsSearchIndexNodes } from '../../vfs';
import type Database from 'better-sqlite3';

/** 从项目内每段回收子树的根开始。单删文件夹也包含其中更早被单独删除的后代。 */
export function planNodePurge(db: Database.Database, project: string, root?: string) {
  return db
    .prepare<
      unknown[],
      {
        id: string;
        parentId: string | null;
        generation: string | number;
        depth: number;
        blocked: number;
      }
    >(
      `
    WITH RECURSIVE tree(id,depth) AS (
      SELECT n.id,0 FROM workspace_nodes n WHERE n.project_id=@project AND n.deleted_at IS NOT NULL AND
      ${root ? 'n.id=@root' : `NOT EXISTS (SELECT 1 FROM workspace_nodes p WHERE p.id=n.parent_id AND p.project_id=n.project_id AND p.deleted_at IS NOT NULL)`}
      UNION ALL SELECT c.id,t.depth+1 FROM workspace_nodes c JOIN tree t ON c.parent_id=t.id
      WHERE c.project_id=@project AND c.deleted_at IS NOT NULL)
    SELECT n.id,n.parent_id AS parentId,coalesce(b.batch_id,n.deleted_at) AS generation,t.depth,
      EXISTS(SELECT 1 FROM workspace_nodes c WHERE c.parent_id=n.id AND (c.project_id IS NOT n.project_id OR c.deleted_at IS NULL)) AS blocked
    FROM tree t JOIN workspace_nodes n ON n.id=t.id LEFT JOIN workspace_node_trash b ON b.node_id=n.id ORDER BY n.id`
    )
    .all(root ? { project, root } : { project });
}
export function reservePurgeNodes(
  db: Database.Database,
  operation: string,
  nodes: readonly { id: string; depth: number }[],
  locations: string[]
) {
  db.prepare(
    'INSERT INTO workspace_purge_locations(node_id,operation) SELECT value,? FROM json_each(?)'
  ).run(operation, JSON.stringify(locations));
  db.prepare(
    `INSERT INTO workspace_purge_nodes(node_id,operation,depth)
    SELECT json_extract(value,'$.id'),?,json_extract(value,'$.depth') FROM json_each(?)`
  ).run(operation, JSON.stringify(nodes.map(({ id, depth }) => ({ id, depth }))));
}
export function purgeNodeBatch(
  db: Database.Database,
  projectId: string,
  operation: string,
  limit: number
) {
  const batch = db
    .prepare<[string, number], { id: string }>(
      `SELECT node_id AS id FROM workspace_purge_nodes
    WHERE operation=? ORDER BY depth DESC,node_id LIMIT ?`
    )
    .all(operation, limit);
  invalidateWorkspaceVfsSearchIndexNodes({ db, projectId, nodeIds: batch.map(row => row.id) });
  // 逐个检查叶子，防止 parent_id 的级联误删未确认的后代。整批共享同一事务。
  const remove = db.prepare(`DELETE FROM workspace_nodes WHERE id=? AND deleted_at IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM workspace_nodes c WHERE c.parent_id=workspace_nodes.id)`);
  for (const { id } of batch)
    if (remove.run(id).changes !== 1) throw Error('回收站内的目录仍有未清理子节点');
  return batch.length;
}

export function releasePurgeLocations(db: Database.Database, operation: string) {
  db.prepare('DELETE FROM workspace_purge_locations WHERE operation=?').run(operation);
}

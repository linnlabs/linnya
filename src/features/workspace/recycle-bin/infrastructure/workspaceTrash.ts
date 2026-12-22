import type Database from 'better-sqlite3';
import { randomUUID } from 'node:crypto';
import {
  ProjectTrashActorSchema,
  type ProjectTrashActor,
  type ProjectTrashEntry,
  type ProjectTrashList,
  type ProjectTrashRestore,
  type ProjectTrashResult,
} from '@app/schemas';
import { createWorkspaceWriteTransaction } from 'src/infra/sqlite/workspaceWriteTransaction';
import { unknownTrashActor } from 'src/domains/action-ledger';
import { requireWorkspaceNodeName } from '../../functions/requireWorkspaceNodeName';

/** 记录 owner 通过这个投影按容器的当前项目取行，包含已回收的文档。 */
export const trashDocumentProjection = 'SELECT id, project_id, deleted_at FROM workspace_nodes';

export function saveWorkspaceTrashBatch(
  db: Database.Database,
  ids: string[],
  actor: ProjectTrashActor
) {
  db.prepare(
    `INSERT OR REPLACE INTO workspace_node_trash(node_id,batch_id,actor_json)
    SELECT value,?,? FROM json_each(?)`
  ).run(randomUUID(), JSON.stringify(actor), JSON.stringify(ids));
}
export function listTrashedNodes(
  db: Database.Database,
  { projectId, cursor, limit }: ProjectTrashList
): ProjectTrashEntry[] {
  const rows = db
    .prepare<
      unknown[],
      {
        id: string;
        name: string;
        parentId: string | null;
        deletedAt: number;
        type: string;
        actor: string | null;
      }
    >(
      `
    SELECT n.id,n.name,n.parent_id AS parentId,n.deleted_at AS deletedAt,n.type,t.actor_json AS actor
    FROM workspace_nodes n LEFT JOIN workspace_node_trash t ON t.node_id=n.id
    WHERE n.project_id=? AND n.deleted_at IS NOT NULL ${cursor ? `AND n.deleted_at<=? AND (n.deleted_at<? OR (?='document' AND n.id>?))` : ''}
    ORDER BY n.deleted_at DESC,n.id LIMIT ?`
    )
    .all(
      projectId,
      ...(cursor ? [cursor.deletedAt, cursor.deletedAt, cursor.kind, cursor.id] : []),
      limit + 1
    );
  return rows.map(({ type, actor, ...row }) => ({
    ...row,
    kind: 'document',
    isFolder: type === 'folder',
    deletedBy: actor ? ProjectTrashActorSchema.parse(JSON.parse(actor)) : unknownTrashActor,
  }));
}

interface TrashNode {
  id: string;
  parentId: string | null;
  name: string;
  deletedAt: number | null;
  batch: string | null;
}
class RestoreConflict extends Error {
  constructor(readonly result: ProjectTrashResult) {
    super(result.kind);
  }
}
export function restoreTrashedNode(
  db: Database.Database,
  request: ProjectTrashRestore,
  publish: (id: string) => void
): ProjectTrashResult {
  const { projectId, item, decision } = request;
  const projection = `SELECT n.id,n.parent_id AS parentId,n.name,n.deleted_at AS deletedAt,t.batch_id AS batch
    FROM workspace_nodes n LEFT JOIN workspace_node_trash t ON t.node_id=n.id`;
  const node = db.prepare<[string, string], TrashNode>(
    `${projection} WHERE n.project_id=? AND n.id=?`
  );
  const restore = createWorkspaceWriteTransaction(db, (): ProjectTrashResult => {
    const target = node.get(projectId, item.id);
    if (!target || target.deletedAt === null) return { kind: 'not_found' };
    const ancestors: TrashNode[] = [];
    for (let id = target.parentId; id; ) {
      const parent = node.get(projectId, id);
      if (!parent) return { kind: 'parent_unavailable' };
      if (parent.deletedAt === null) break;
      ancestors.push(parent);
      id = parent.parentId;
    }
    const descendants =
      target.batch === null
        ? []
        : db
            .prepare<[string, string, string], TrashNode>(
              `WITH RECURSIVE children(id) AS (
      SELECT ? UNION ALL SELECT n.id FROM workspace_nodes n JOIN children c ON n.parent_id=c.id
      JOIN workspace_node_trash t ON t.node_id=n.id WHERE n.project_id=? AND t.batch_id=? AND n.deleted_at IS NOT NULL)
      ${projection} JOIN children c ON c.id=n.id`
            )
            .all(target.id, projectId, target.batch)
            .filter(row => row.id !== target.id);
    const conflict = db.prepare<
      [string, string | null, string],
      { id: string }
    >(`SELECT id FROM workspace_nodes
      WHERE project_id=? AND parent_id IS ? AND name=? AND deleted_at IS NULL`);
    const update = db.prepare(
      'UPDATE workspace_nodes SET name=?,deleted_at=NULL,updated_at=? WHERE id=?'
    );
    const forget = db.prepare('DELETE FROM workspace_node_trash WHERE node_id=?');
    const pending = db.prepare('SELECT 1 FROM workspace_purge_nodes WHERE node_id=?');
    for (const row of [...ancestors.reverse(), target, ...descendants]) {
      if (pending.get(row.id))
        throw new RestoreConflict({ kind: 'purge_blocked' });
      const name =
        decision?.kind === 'rename' && Object.prototype.hasOwnProperty.call(decision.names, row.id)
          ? requireWorkspaceNodeName(decision.names[row.id])
          : row.name;
      const existing = conflict.get(projectId, row.parentId, name);
      if (existing)
        throw new RestoreConflict({
          kind: 'name_conflict',
          nodeId: row.id,
          existingId: existing.id,
          name,
          parentId: row.parentId,
        });
      update.run(name, Date.now(), row.id);
      forget.run(row.id);
    }
    return {
      kind: 'restored',
      ancestorIds: ancestors.map(row => row.id),
      descendantIds: descendants.map(row => row.id),
    };
  });
  try {
    const result = restore();
    if (result.kind === 'restored')
      for (const id of [...result.ancestorIds, item.id, ...result.descendantIds]) publish(id);
    return result;
  } catch (error) {
    if (error instanceof RestoreConflict) return error.result;
    throw error;
  }
}

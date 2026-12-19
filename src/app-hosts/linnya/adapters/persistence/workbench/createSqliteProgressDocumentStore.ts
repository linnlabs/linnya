import type Database from 'better-sqlite3';
import { createConnectionSignal } from '../../../../../infra/sqlite/connectionSignal';
import { createWorkspaceWriteTransaction } from '../../../../../infra/sqlite/workspaceWriteTransaction';
import type { ProgressDocumentNode, ProgressDocumentStore } from '../../../application/workbench';

const progressDocuments = createConnectionSignal<[]>();

/** 有项目改了指定。命令与界面是两处写入，都经这个 store 通知。 */
export const subscribeProgressDocumentChanges = progressDocuments.subscribe;

const SELECT_NODE = `
  SELECT node.project_id AS projectId, node.id AS documentId, node.name AS title, node.updated_at AS updatedAt
  FROM workspace_nodes node`;

/** 指定关系只认仍在本项目里的活动文档：移到别的项目或进回收站后视为没指定。 */
export function createSqliteProgressDocumentStore(db: Database.Database): ProgressDocumentStore {
  return {
    list(projectId) {
      const rows = db.prepare<[{ projectId: string | null }], ProgressDocumentNode>(`
        ${SELECT_NODE}
        JOIN project_progress_documents chosen
          ON chosen.document_node_id = node.id AND chosen.project_id = node.project_id
        WHERE node.deleted_at IS NULL AND ($projectId IS NULL OR node.project_id = $projectId)
      `).all({ projectId: projectId ?? null });
      return rows;
    },
    findDocument(projectId, documentId) {
      return db.prepare<[string, string], ProgressDocumentNode>(`
        ${SELECT_NODE} WHERE node.project_id = ? AND node.id = ? AND node.type = 'document' AND node.deleted_at IS NULL
      `).get(projectId, documentId) ?? null;
    },
    write(projectId, documentId, at) {
      createWorkspaceWriteTransaction(db, () => {
        db.prepare(`
          INSERT INTO project_progress_documents (project_id, document_node_id, updated_at) VALUES (?, ?, ?)
          ON CONFLICT(project_id) DO UPDATE SET document_node_id = excluded.document_node_id, updated_at = excluded.updated_at
        `).run(projectId, documentId, at);
      })();
      progressDocuments.notify(db);
    },
    clear(projectId) {
      createWorkspaceWriteTransaction(db, () => {
        db.prepare('DELETE FROM project_progress_documents WHERE project_id = ?').run(projectId);
      })();
      progressDocuments.notify(db);
    },
  };
}

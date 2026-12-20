import type Database from 'better-sqlite3';
import { WorkbenchProjectStatusSchema, type WorkbenchProjectStatus } from '@app/schemas/workbench';
import { assertProjectExists } from 'src/domains/projects';
import { createDatabaseSignal } from 'src/infra/sqlite/databaseSignal';
import { createWorkspaceWriteTransaction } from 'src/infra/sqlite/workspaceWriteTransaction';
import type { ProjectStatusStore } from '../../../application/workbench';

const changes = createDatabaseSignal();
export const subscribeProjectStatusChanges = changes.subscribe;

export function createSqliteProjectStatusStore(db: Database.Database): ProjectStatusStore {
  return {
    list(projectId) {
      const rows = db.prepare<[{ projectId: string | null }], WorkbenchProjectStatus & { project_id: string }>(`
        SELECT project_id, health, headline, updated_at, updated_by, conversation_id
        FROM project_statuses WHERE $projectId IS NULL OR project_id = $projectId
      `).all({ projectId: projectId ?? null });
      return new Map(rows.map(({ project_id, ...status }) => [project_id, WorkbenchProjectStatusSchema.parse(status)]));
    },
    replace(projectId, status) {
      createWorkspaceWriteTransaction(db, () => {
        assertProjectExists(db, projectId);
        if (status === null) {
          db.prepare('DELETE FROM project_statuses WHERE project_id = ?').run(projectId);
          return;
        }
        db.prepare(`
          INSERT INTO project_statuses (project_id, health, headline, updated_at, updated_by, conversation_id)
          VALUES (@projectId, @health, @headline, @updated_at, @updated_by, @conversation_id)
          ON CONFLICT(project_id) DO UPDATE SET health = excluded.health, headline = excluded.headline,
            updated_at = excluded.updated_at, updated_by = excluded.updated_by, conversation_id = excluded.conversation_id
        `).run({ projectId, ...status });
      })();
      changes.notify(db);
    },
  };
}

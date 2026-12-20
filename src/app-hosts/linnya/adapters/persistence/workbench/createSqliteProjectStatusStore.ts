import type Database from 'better-sqlite3';
import { WorkbenchProjectStatusSchema, type WorkbenchProjectStatus } from '@app/schemas/workbench';
import { assertProjectExists } from 'src/domains/projects';
import { createDatabaseSignal } from 'src/infra/sqlite/databaseSignal';
import { createWorkspaceWriteTransaction } from 'src/infra/sqlite/workspaceWriteTransaction';
import type { ProjectStatusStore } from '../../../application/workbench';

const changes = createDatabaseSignal();
export const subscribeProjectStatusChanges = changes.subscribe;

export function createSqliteProjectStatusStore(db: Database.Database): ProjectStatusStore {
  function list(projectId?: string): ReadonlyMap<string, WorkbenchProjectStatus> {
    // 按追加顺序取最后一条，时钟回拨或同毫秒连写也不会颠倒。先取末条再排除清除记录，避免旧状态复现。
    const rows = db.prepare<[{ projectId: string | null }], WorkbenchProjectStatus & { project_id: string }>(`
      SELECT s.project_id, s.health, s.headline, s.updated_at, s.updated_by, s.conversation_id
      FROM projects p JOIN project_status_changes s ON s.id = (
        SELECT id FROM project_status_changes WHERE project_id = p.id ORDER BY id DESC LIMIT 1
      )
      WHERE p.deleted_at IS NULL AND s.health IS NOT NULL ${projectId === undefined ? '' : 'AND p.id = $projectId'}
    `).all({ projectId: projectId ?? null });
    return new Map(rows.map(({ project_id, ...status }) => [project_id, WorkbenchProjectStatusSchema.parse(status)]));
  }
  return {
    list,
    append(projectId, status, attribution) {
      createWorkspaceWriteTransaction(db, () => {
        assertProjectExists(db, projectId);
        // 重申同一判断也有时间意义。只有本来就没有状态时的清除不产生新事实。
        if (status === null && !list(projectId).has(projectId)) return;
        db.prepare(`
          INSERT INTO project_status_changes (project_id, health, headline, updated_at, updated_by, conversation_id)
          VALUES (@projectId, @health, @headline, @updated_at, @updated_by, @conversation_id)
        `).run({ projectId, health: status?.health ?? null, headline: status?.headline ?? null, ...attribution });
      })();
      changes.notify(db);
    },
  };
}

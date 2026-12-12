import type Database from 'better-sqlite3';
import { createWorkspaceWriteTransaction } from 'src/infra/sqlite/workspaceWriteTransaction';

/** 同一项返回的图片共同取得项目归属；已登记的同内容资产沿用原身份。 */
export function registerGeneratedProjectAssets(db: Database.Database, projectId: string, assetIds: readonly string[]): void {
  const insert = db.prepare(`INSERT INTO project_asset_links (project_id, asset_id, origin, created_at)
    VALUES (?, ?, 'generation', ?) ON CONFLICT(project_id, asset_id) DO NOTHING`);
  createWorkspaceWriteTransaction(db, () => {
    for (const id of assetIds) insert.run(projectId, id, Date.now());
  })();
}

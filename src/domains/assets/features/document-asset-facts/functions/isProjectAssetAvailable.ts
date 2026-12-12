import type Database from 'better-sqlite3';

/** 项目成员关系或活动项目文档的归属都能证明可用。仅有会话登记的资产还需由 Host 接管。 */
export function isProjectAssetAvailable(
  db: Database.Database,
  projectId: string,
  assetId: string,
  ownsDocument: (id: string) => boolean
) {
  if (!db.prepare("SELECT 1 FROM assets WHERE id=? AND storage_status='local'").get(assetId))
    return false;
  if (
    db
      .prepare('SELECT 1 FROM project_asset_links WHERE project_id=? AND asset_id=?')
      .get(projectId, assetId)
  )
    return true;
  return db
    .prepare<[string], { document_node_id: string }>(
      'SELECT document_node_id FROM document_asset_links WHERE asset_id=?'
    )
    .all(assetId)
    .some(row => ownsDocument(row.document_node_id));
}

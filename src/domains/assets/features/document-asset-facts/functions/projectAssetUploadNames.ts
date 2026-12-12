import type Database from 'better-sqlite3';

export function readProjectUploadNames(
  db: Database.Database,
  project: string,
  ids: readonly string[]
) {
  return db
    .prepare<[string, string], { assetId: string; name: string }>(
      `SELECT asset_id AS assetId,file_name AS name
    FROM json_each(?) wanted CROSS JOIN project_asset_upload_names n WHERE n.project_id=? AND n.asset_id=wanted.value`
    )
    .all(JSON.stringify(ids), project);
}

export function listAvailableProjectAssetIds(
  db: Database.Database,
  project: string,
  ids: readonly string[],
  activeDocuments: string
) {
  return db
    .prepare<[string, string, string], { id: string }>(
      `SELECT a.id FROM json_each(?) wanted CROSS JOIN assets a
    WHERE a.id=wanted.value AND a.storage_status='local' AND (EXISTS (
      SELECT 1 FROM project_asset_links p WHERE p.project_id=? AND p.asset_id=a.id) OR EXISTS (
      SELECT 1 FROM document_asset_links d CROSS JOIN (${activeDocuments}) n ON n.id=d.document_node_id
      WHERE d.asset_id=a.id AND n.project_id=?))`
    )
    .all(JSON.stringify([...new Set(ids)]), project, project)
    .map(row => row.id);
}

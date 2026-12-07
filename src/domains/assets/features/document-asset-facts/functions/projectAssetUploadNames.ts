import type Database from 'better-sqlite3';

/** 同一内容可在多个项目以不同名称上传。只保留该项目首次登记的 basename。 */
export function rememberProjectAssetName(
  db: Database.Database,
  project: string,
  id: string,
  name: string
) {
  if (!isUploadBasename(name)) throw new Error('上传文件名必须是文件的原名');
  db.prepare(
    `INSERT INTO project_asset_upload_names(project_id,asset_id,file_name) VALUES(?,?,?)
    ON CONFLICT(project_id,asset_id) DO NOTHING`
  ).run(project, id, name);
}
export function isUploadBasename(name: string) {
  return (
    !!name.trim() &&
    name !== '.' &&
    name !== '..' &&
    !name.includes('/') &&
    !name.includes('\\') &&
    !name.includes('\0')
  );
}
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

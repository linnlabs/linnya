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

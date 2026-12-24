import type Database from 'better-sqlite3';
import { z } from 'zod';
import { ProjectNotFoundError } from '../../../definitions/projectErrors';

const StoredPathSchema = z.string().nullish();

/** 位置存在 projects.metadata_json 的 `local_folder` 里；公开项目记录不带它，命令行也就看不到、改不了。 */
export function readLocalFolderPath(db: Database.Database, projectId: string): string | undefined {
  const stored: unknown = db
    .prepare("SELECT json_extract(metadata_json, '$.local_folder') FROM projects WHERE id = ? AND deleted_at IS NULL")
    .pluck()
    .get(projectId);
  return StoredPathSchema.parse(stored) ?? undefined;
}

/** 只改自己的键，保留 metadata_json 里的其他内容。 */
export function writeLocalFolderPath(db: Database.Database, projectId: string, folderPath: string | null): void {
  const { changes } = folderPath === null
    ? db.prepare("UPDATE projects SET metadata_json = json_remove(metadata_json, '$.local_folder') WHERE id = ? AND deleted_at IS NULL")
      .run(projectId)
    : db.prepare("UPDATE projects SET metadata_json = json_set(COALESCE(metadata_json, '{}'), '$.local_folder', ?) WHERE id = ? AND deleted_at IS NULL")
      .run(folderPath, projectId);
  if (changes === 0) throw new ProjectNotFoundError(projectId);
}

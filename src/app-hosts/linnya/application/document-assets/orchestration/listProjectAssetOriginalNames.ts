import type Database from 'better-sqlite3';
import { assertProjectExists } from 'src/domains/projects';
import {
  listAvailableProjectAssetIds,
  isUploadBasename,
  readProjectUploadNames,
} from 'src/domains/assets/features/document-asset-facts';
import { activeWorkspaceDocumentProjects } from 'src/features/workspace/infrastructure/sqlite/workspaceDocumentProjection';
import { readUserUploadNames } from '../../../adapters/persistence/event-store/event-asset-links/readUserUploadNames';

export function listProjectAssetOriginalNames(
  db: Database.Database,
  project: string,
  ids: readonly string[]
) {
  return db
    .transaction(() => {
      assertProjectExists(db, project);
      const owned = listAvailableProjectAssetIds(db, project, ids, activeWorkspaceDocumentProjects);
      return Object.fromEntries(readAvailableAssetNames(db, project, owned));
    })
    .deferred();
}

/** 上层已在当前快照确认项目归属，目录和按 ID 查询须采用同一个原名。 */
export function readAvailableAssetNames(db: Database.Database, project: string, owned: readonly string[]) {
  const names = new Map(
    readProjectUploadNames(db, project, owned).map(row => [row.assetId, row.name])
  );
  const missing = owned.filter(id => !names.has(id));
  if (missing.length)
    for (const { assetId, name } of readUserUploadNames(db, project, missing)) {
      if (!names.has(assetId) && isUploadBasename(name)) names.set(assetId, name);
    }
  return names;
}

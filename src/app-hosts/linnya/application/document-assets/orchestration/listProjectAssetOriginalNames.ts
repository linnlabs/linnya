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
      const names = new Map(
        readProjectUploadNames(db, project, owned).map(row => [row.assetId, row.name])
      );
      const missing = owned.filter(id => !names.has(id));
      if (missing.length)
        for (const { assetId, name } of readUserUploadNames(db, project, missing)) {
          if (!names.has(assetId) && isUploadBasename(name)) names.set(assetId, name);
        }
      return Object.fromEntries(names);
    })
    .deferred();
}

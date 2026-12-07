import type Database from 'better-sqlite3';
import { projectImagePage } from '@linnya/plugin-host-contract/backend/project-images/page';
import type { ProjectImageQuery } from '@linnya/plugin-host-contract/backend/projectReadRuntime';
import { assertProjectExists } from 'src/domains/projects';
import { iterateProjectImageFacts, type ProjectImageFact } from 'src/domains/assets/features/document-asset-facts';
import { activeWorkspaceDocumentProjects } from 'src/features/workspace/infrastructure/sqlite/workspaceDocumentProjection';
import { readAvailableAssetNames } from './listProjectAssetOriginalNames';

export function listProjectImages(db: Database.Database, projectId: string, query: ProjectImageQuery = {}) {
  function named(facts: readonly ProjectImageFact[]) {
    const names = readAvailableAssetNames(db, projectId, facts.map(item => item.assetId));
    return facts.map(fact => ({ ...fact, originalName: names.get(fact.assetId) ?? null, thumbnail: { projectId, assetId: fact.assetId } }));
  }
  function* candidates() {
    // 搜索要匹配登记名和旧上传名。分批解析，命中一页即结束 SQLite 迭代，不在内存展开整个项目。
    let batch: ProjectImageFact[] = [];
    for (const fact of iterateProjectImageFacts(db, projectId, query.afterAssetId ?? '', activeWorkspaceDocumentProjects)) {
      batch.push(fact);
      if (batch.length === 64) {
        yield* named(batch);
        batch = [];
      }
    }
    if (batch.length) yield* named(batch);
  }
  return db.transaction(() => {
    assertProjectExists(db, projectId);
    return projectImagePage(query, candidates());
  }).deferred();
}

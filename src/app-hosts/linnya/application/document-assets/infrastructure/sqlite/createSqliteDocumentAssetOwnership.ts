import { rememberProjectAssetName } from 'src/domains/assets/features/document-asset-facts/registerUploadName';
import { readWorkspaceDocumentMetadata } from 'src/features/workspace/infrastructure/sqlite/workspaceDocumentProjection';
import { createWorkspaceWriteTransaction } from 'src/infra/sqlite/workspaceWriteTransaction';
import type Database from 'better-sqlite3';
import type { DocumentAssetOwnershipPort } from '../../definitions/documentAssetOwnership';

export function createSqliteDocumentAssetOwnership(
  db: Database.Database
): DocumentAssetOwnershipPort {
  const insertOwnership = db.prepare(`
    INSERT OR IGNORE INTO document_asset_links (
      document_node_id, asset_id, usage_hint
    ) VALUES (?, ?, ?)
  `);
  const findOwnership = db.prepare<[string, string], { readonly found: 1 }>(`
    SELECT 1 AS found
    FROM document_asset_links
    WHERE document_node_id = ? AND asset_id = ?
  `);

  const ownNamed = createWorkspaceWriteTransaction(db, (input: Parameters<DocumentAssetOwnershipPort['ensureOwnership']>[0], name: string) => {
    insertOwnership.run(input.documentId, input.assetId, input.usageHint);
    const project = readWorkspaceDocumentMetadata(db,input.documentId)?.projectId;
    if (project) rememberProjectAssetName(db,project,input.assetId,name);
  });
  return {
    ensureOwnership(input) {
      // 传入原名时两项事实一起提交；原有的无名归属仍只需一条写语句。
      if (input.fileName !== undefined) ownNamed(input,input.fileName);
      else insertOwnership.run(input.documentId,input.assetId,input.usageHint);
    },
    hasOwnership(input): boolean {
      return findOwnership.get(input.documentId, input.assetId)?.found === 1;
    },
  };
}

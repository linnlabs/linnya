import type Database from 'better-sqlite3';
import { isProjectAssetAvailable } from 'src/domains/assets/features/document-asset-facts';
import { createSqliteSemanticLayer } from 'src/domains/semantic-layer';
import { readWorkspaceDocumentIdentity } from 'src/features/workspace/infrastructure/sqlite/workspaceDocumentProjection';
import { findRegisteredAgentDefinitionById } from '../../../agent-registry/agentDefinitionResolver';

export function createHostSemanticLayer(db: Database.Database, acceptsRecords?: (nodeType:string)=>boolean) {
  const documents = { read: (id: string) => readWorkspaceDocumentIdentity(db, id) };
  return createSqliteSemanticLayer(db, documents, {
    acceptsRecords,
    references: {
      hasAgent: id => findRegisteredAgentDefinitionById(id) !== undefined,
      hasAsset: (project, id) =>
        isProjectAssetAvailable(db, project, id, documentId => {
          const doc = documents.read(documentId);
          return doc?.projectId === project && doc.deletedAt === null;
        }),
    },
  });
}

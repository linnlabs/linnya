import { documentHookConnection } from '../../plugin-registry/documentTypeBackendDatabaseAdapter';
import { AsyncLocalStorage } from 'node:async_hooks';
import type Database from 'better-sqlite3';
import { createDocumentRecordTag, createSqliteSemanticLayer } from 'src/domains/semantic-layer';
import { readWorkspaceDocumentIdentity } from 'src/features/workspace/infrastructure/sqlite/workspaceDocumentProjection';
import { createWorkspaceWriteTransaction } from 'src/infra/sqlite/workspaceWriteTransaction';
import { getDocumentTypeBackendHook } from 'src/plugin-sdk/backend/documentTypeBackendHook';

interface Destination {
  type: string;
  projectId: string | null;
  parentId: string | null;
  name: string;
}
const copy = new AsyncLocalStorage<
  Destination & { db: Database.Database; sourceDocumentId: string }
>();

/** 复制钩子可异步读内容，写事务只包住真正的目标节点与标签。并行复制各用自己的来源。 */
export function withDocumentRecordTagCopy<T>(
  db: Database.Database,
  destination: Destination,
  sourceDocumentId: string,
  duplicate: () => T
) {
  return copy.run({ ...destination, db, sourceDocumentId }, duplicate);
}

export function insertWorkspaceNodeWithRecordTag(
  connection: Database.Database,
  id: string,
  node: Destination,
  insert: () => void
) {
  if (
    !node.projectId ||
    !getDocumentTypeBackendHook(node.type, { includeDisabled: true })?.ownsRecordTag
  ) {
    insert();
    return;
  }
  const db = documentHookConnection(connection) ?? connection;
  createWorkspaceWriteTransaction(db, () => {
    insert();
    const request = copy.getStore();
    const source =
      request &&
      request.db === db &&
      request.type === node.type &&
      request.projectId === node.projectId &&
      request.parentId === node.parentId &&
      request.name === node.name
        ? request.sourceDocumentId
        : undefined;
    const documents = { read: (id: string) => readWorkspaceDocumentIdentity(db, id) };
    if (source) {
      const original = documents.read(source);
      if (
        !original ||
        original.projectId !== node.projectId ||
        original.nodeType !== node.type ||
        original.deletedAt !== null
      ) {
        throw new Error('来源文档已不在当前项目，无法复制记录标签');
      }
    }
    createDocumentRecordTag(db, createSqliteSemanticLayer(db, documents), id, source);
  })();
}

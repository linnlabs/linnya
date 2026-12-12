import { registerDocumentAssetOwnership } from '../../application/document-assets';
import { isProjectAssetAvailable } from 'src/domains/assets/features/document-asset-facts';
import {
  adaptDocumentTypeBackendDatabase,
  documentHookConnection,
} from '../../plugin-registry/documentTypeBackendDatabaseAdapter';
import { AsyncLocalStorage } from 'node:async_hooks';
import type Database from 'better-sqlite3';
import {
  copyDocumentRecords,
  createDocumentRecordTag,
  createSqliteSemanticLayer,
  readDocumentRecordTag,
} from 'src/domains/semantic-layer';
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
  Destination & {
    db: Database.Database;
    sourceDocumentId: string;
    maps: Map<string, Readonly<Record<string, string>>>;
  }
>();

/** 复制钩子可异步读内容，写事务只包住真正的目标节点与标签。并行复制各用自己的来源。 */
export function withDocumentRecordTagCopy<T>(
  db: Database.Database,
  destination: Destination,
  sourceDocumentId: string,
  duplicate: (readCopiedFieldIds: (id: string) => Readonly<Record<string, string>>) => T
) {
  const maps = new Map<string, Readonly<Record<string, string>>>();
  return copy.run({ ...destination, db, sourceDocumentId, maps }, () =>
    duplicate(id => {
      const mapping = maps.get(id);
      if (!mapping || !readDocumentRecordTag(db, id))
        throw new Error('请先在本次复制中创建目标文档');
      return mapping;
    })
  );
}

export function insertWorkspaceNodeWithRecordTag(
  connection: Database.Database,
  id: string,
  node: Destination,
  insert: () => void
) {
  const hook = getDocumentTypeBackendHook(node.type, { includeDisabled: true });
  const project = node.projectId;
  if (!project || !hook?.ownsRecordTag) {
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
    const layer = createSqliteSemanticLayer(db, documents);
    const tag = createDocumentRecordTag(db, layer, id);
    if (request && source) {
      const layout =
        hook.readRecordTagIds?.({ db: adaptDocumentTypeBackendDatabase(db), documentId: source }) ??
        [];
      const { fieldIds, assetIds } = copyDocumentRecords(db, layer, {
        source,
        destination: id,
        sourceTag: readDocumentRecordTag(db, source),
        tag,
        layout,
        project,
        type: node.type,
      });
      // 已不可用的附件仍保留原身份；可用资产在同一事务给副本登记归属，原文档清空后仍可使用。
      const available = assetIds.filter(asset =>
        isProjectAssetAvailable(db, project, asset, doc => {
          const node = documents.read(doc);
          return node?.projectId === project && node.deletedAt === null;
        })
      );
      registerDocumentAssetOwnership({
        database: db,
        documentId: id,
        assetIds: available,
        usageHint: 'semantic-record',
      });
      request.maps.set(id, Object.freeze(fieldIds));
    }
  })();
}

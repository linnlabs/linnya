import type { SemanticRecordPort, SemanticObjectWindowRequest } from '@linnya/plugin-host-contract/backend/semanticRecords';
import { consumeRecordClaimRevocation } from './recordClaimRevocationEvent';
import { adaptDocumentTypeBackendDatabase } from '../../../plugin-registry/documentTypeBackendDatabaseAdapter';
import { runPluginRecordRead, runPluginRecordWrite } from './pluginRecordActor';
import type Database from 'better-sqlite3';
import {
  createSqliteRecordPort, readProjectObjectWindow,
  readDocumentRecordTag,
  resolveDocumentRecordLayout,
  SemanticLayerError,
  createRecordPositionMaintenance,
} from 'src/domains/semantic-layer';
import { readWorkspaceDocumentIdentity, activeWorkspaceDocumentProjects } from 'src/features/workspace/infrastructure/sqlite/workspaceDocumentProjection';
import { getDocumentTypeBackendHook, listDocumentTypeBackendHooks } from 'src/plugin-sdk/backend/documentTypeBackendHook';
import { getLogger } from 'src/shared/logger';
import { createHostSemanticLayer } from '../../semantic-schema/orchestration/createHostSemanticLayer';
import { pauseRecordWrites, RECORD_CHUNK_SIZE } from './recordWriteChunks';
import { createClaimRevocationNoticeStore } from '../../../adapters/persistence/claim-revocation-notices';
import { SQLiteRunRegistryStore } from '../../../adapters/persistence/run-registry';

const running = new WeakSet<Database.Database>();
function schedule(
  db: Database.Database,
  maintenance: ReturnType<typeof createRecordPositionMaintenance>
) {
  if (running.has(db) || !maintenance.pending()) return;
  running.add(db);
  // 调用者可能还有外层事务；只在下一个事件循环看到已提交的任务后开始整理。
  void (async () => {
    do {
      await pauseRecordWrites();
    } while (db.open && maintenance.step(RECORD_CHUNK_SIZE));
  })()
    .catch(error =>
      getLogger('SemanticRecords').error('位置整理中断，任务在下次打开或写入时续做', error)
    )
    .finally(() => running.delete(db));
}

export function createHostRecordPort(db: Database.Database, project: string): SemanticRecordPort {
  const hookDb = adaptDocumentTypeBackendDatabase(db);
  const documents = { read: (id: string) => readWorkspaceDocumentIdentity(db, id) };
  const acceptsRecords = (type: string) => {
    const hook = getDocumentTypeBackendHook(type);
    return !!(hook?.ownsRecordTag || hook?.readRecordTagIds);
  };
  const port = createSqliteRecordPort(db, project, createHostSemanticLayer(db, acceptsRecords), {
    documents,
    acceptsRecords,
    tagIds(documentId) {
      const node = documents.read(documentId);
      const hook = node && getDocumentTypeBackendHook(node.nodeType);
      const layout = hook?.readRecordTagIds?.({ db:hookDb, documentId }) ?? [];
      if (!hook?.ownsRecordTag) return layout;
      const owned = readDocumentRecordTag(db, documentId);
      if (!owned && !hook.readRecordTagIds) throw new SemanticLayerError('unknown_tag', '该文档创建时没有专属标签');
      return owned ? [...new Set([owned, ...resolveDocumentRecordLayout(db,documentId,layout)])] : layout;
    },
  });
  const maintenance = createRecordPositionMaintenance(db);
  schedule(db, maintenance);
  return {
    ...port,
    duplicateField: input => runPluginRecordWrite(() => port.duplicateField(input)),
    revokeClaim(event, { id, expectedRevision, cells, notice, summary, stopActiveRun }) {
      const authorization = consumeRecordClaimRevocation(event, { projectId: project, id, expectedRevision, notice, stopActiveRun });
      if (!authorization) return { kind: 'user_interface_required' };
      return port.revokeClaim({ id, expectedRevision, cells }, (conversationId, receipt) => {
        const stopRunId = stopActiveRun ? new SQLiteRunRegistryStore(db).readExecutingForegroundRootId(conversationId) : null;
        const noticeId = createClaimRevocationNoticeStore(db).enqueue({
          conversationId, recordId: id, revision: receipt.revision, stopRunId, summary,
          notice: notice?.trim() ?? `用户已结束你对记录 ${id} 的领取。`,
        });
        if (stopRunId && noticeId) authorization.onNoticeEnqueued?.(noticeId);
      });
    },
    readCaller: () => runPluginRecordRead(port.readCaller),
    write(...args: Parameters<typeof port.write>) {
      const result = runPluginRecordWrite(() => port.write(...args));
      schedule(db, maintenance);
      return result;
    },
    writeBatch(...args: Parameters<typeof port.writeBatch>) {
      const result = runPluginRecordWrite(() => port.writeBatch(...args));
      schedule(db, maintenance);
      return result;
    },
  };
}

export function readHostSemanticObjectWindow(db: Database.Database, project: string, request: SemanticObjectWindowRequest) {
  const types = listDocumentTypeBackendHooks().filter(hook => hook.ownsRecordTag || hook.readRecordTagIds).map(hook=>hook.docType);
  return readProjectObjectWindow(db,createHostSemanticLayer(db),activeWorkspaceDocumentProjects,types,project,request);
}

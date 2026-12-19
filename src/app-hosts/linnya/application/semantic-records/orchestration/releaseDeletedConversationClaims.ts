import type Database from 'better-sqlite3';
import { listConversationRecordClaims } from 'src/domains/semantic-layer';
import { readWorkspaceDocumentIdentity } from 'src/features/workspace/infrastructure/sqlite/workspaceDocumentProjection';
import { getDocumentTypeBackendHook } from 'src/plugin-sdk/backend/documentTypeBackendHook';
import { getLogger } from 'src/shared/logger';
import { adaptDocumentTypeBackendDatabase } from '../../../plugin-registry/documentTypeBackendDatabaseAdapter';
import { createHostSemanticLayer } from '../../semantic-schema';

/** 由清理任务的完成事务调用。对话事实已删除，不能借用某次运行身份，也没有接收通知的对话。 */
export function releaseDeletedConversationClaims(db: Database.Database, conversationId: string) {
  const claims = listConversationRecordClaims(db, conversationId);
  if (!claims.length) return;
  const layer = createHostSemanticLayer(db);
  const hookDb = adaptDocumentTypeBackendDatabase(db);
  layer.withRecordDefinitions(() => {
    for (const { id, containerId, revision } of claims) {
      const document = readWorkspaceDocumentIdentity(db, containerId);
      if (!document?.projectId)
        throw new Error(`Missing project for record container ${containerId}`);
      const hook = getDocumentTypeBackendHook(document.nodeType);
      // 未启用的文档类型无法解释联动字段，保留清理任务供重试，避免只清领取而丢掉恢复依据。
      if (!hook) {
        getLogger('SemanticRecords').warn(
          '记录容器类型不可用，保留对话清理任务和领取，待启用后重试',
          {
            conversationId,
            containerId,
            nodeType: document.nodeType,
          }
        );
        throw new Error(`Unavailable record container type ${document.nodeType}`);
      }
      layer.revokeRecordClaim(
        { projectId: document.projectId, ref: { kind: 'record', id }, expectedRevision: revision },
        ({ fields, values }) =>
          hook.readRecordClaimReleasePatch?.({
            db: hookDb,
            documentId: containerId,
            recordId: id,
            fields: fields.map(field => field.property),
            values,
          }) ?? {}
      );
    }
  });
}

import { randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import { DocumentMentionLinkRequestSchema, JsonValueSchema, type DocumentMentionLinkResult } from '@app/schemas';
import { linkTextMention, readMentionPhrase } from '@linnya/markdown-document-core/reference-occurrences';
import { recordScopedDocumentAction } from 'src/domains/action-ledger';
import { PendingRevisionApplyService } from 'src/domains/markdown';
import type { WorkspaceMutationPublisher } from 'src/features/workspace/definitions/workspaceMutationPublisher';
import { createWorkspaceDocumentUpdatedEvent } from 'src/features/workspace/functions/createWorkspaceDocumentMutationEvent';
import { readWorkspaceDocumentIdentity } from 'src/features/workspace/infrastructure/sqlite/workspaceDocumentProjection';
import { createMarkdownDocumentStore } from '../../markdown-image-assets';

type Identity = NonNullable<ReturnType<typeof readWorkspaceDocumentIdentity>>;

/**
 * 把“可能提及”的那处文字设为引用：改的是来源文档的正文，与用户在编辑器里插入引用走同一个提交入口
 * （版本与待处理修订都要和读到的一致，引用索引同事务更新），记入操作记录并广播文档变化，
 * 来源若正在别的标签里打开，会按远端变化合并进来。
 */
export async function linkDocumentMention(
  db: Database.Database,
  input: unknown,
  publisher: WorkspaceMutationPublisher,
): Promise<DocumentMentionLinkResult> {
  const request = DocumentMentionLinkRequestSchema.parse(input);
  const target = readWorkspaceDocumentIdentity(db, request.documentId);
  const source = readWorkspaceDocumentIdentity(db, request.sourceDocumentId);
  const visible = (node: Identity | null): node is Identity => node !== null && node.deletedAt === null && node.projectId === request.projectId;
  if (!visible(target) || !visible(source) || source.nodeType !== 'document') return { status: 'unavailable' };
  const phrase = readMentionPhrase(target.name);
  if (!phrase) return { status: 'mention_changed' };

  const store = createMarkdownDocumentStore(db);
  const version = store.getLatestVersion(source.id);
  if (!version) throw new Error(`Markdown document version missing: ${source.id}`);
  const pendings = store.getPendingRevisions(source.id);
  // 修订是整段替换：在有待处理修订的段落里建引用，接受修订时会被冲掉。
  if (pendings.some(pending => pending.target_block_id === request.blockId)) return { status: 'pending_revision' };
  const linked = linkTextMention(
    JsonValueSchema.parse(store.getDocument(source.id)),
    { rootBlockId: request.blockId, ordinal: request.ordinal, phrase },
    { documentId: target.id, referenceId: randomUUID() },
  );
  if (!linked) return { status: 'mention_changed' };

  const result = await new PendingRevisionApplyService(store).commitEditorRevision({
    documentId: source.id,
    expectedVersionNumber: version.version_number,
    expectedPending: pendings.map(pending => ({ id: pending.id, revision: pending.revision })),
    baseline: linked,
  }, (before, after) => {
    if (source.projectId) recordScopedDocumentAction(db, {
      projectId: source.projectId, documentId: source.id, documentType: source.nodeType, action: 'update',
      beforeRef: String(before), afterRef: String(after),
    });
  });
  publisher.publish(createWorkspaceDocumentUpdatedEvent({
    node: { id: source.id, project_id: source.projectId, type: source.nodeType },
    mutationKind: 'version', versionNumber: result.versionNumber, source: 'user',
  }));
  return { status: 'linked' };
}

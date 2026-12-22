import { randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import {
  MarkdownBlockExtractionCommitSchema,
  normalizeWorkspaceNodeName,
  type MarkdownBlockExtractionResult,
} from '@app/schemas';
import { recordScopedDocumentAction } from 'src/domains/action-ledger';
import { openDocumentCommentTable } from 'src/domains/comments';
import {
  isMarkdownRevisionExpectationCurrent,
  PendingRevisionApplyService,
  retargetExtractedBlockReferences,
  splitBlockExtraction,
  type BlockExtractionIdentities,
} from 'src/domains/markdown';
import { createWorkspaceDocumentUpdatedEvent } from 'src/features/workspace/functions/createWorkspaceDocumentMutationEvent';
import { createWorkspaceWriteTransaction } from 'src/infra/sqlite/workspaceWriteTransaction';
import { generateEditorBlockId, generateEditorRootBlockId } from 'src/shared/utils/idUtils';
import { createMarkdownDocumentStore } from '../../markdown-image-assets';
import type { ExtractionPorts } from '../definitions/markdownBlockExtraction';
import { readExtractionSource, readExtractionState, type MarkdownBody } from './readExtractionState';

const IDENTITIES: BlockExtractionIdentities = {
  rootBlockId: generateEditorRootBlockId,
  blockId: generateEditorBlockId,
  referenceId: randomUUID,
};

type Updated = { readonly body: MarkdownBody; readonly versionNumber: number };

/**
 * 抽成新笔记：新建文档、改写原文、把别处指向被抽走部分的引用改指新笔记，全部在一个写事务里完成，
 * 任何一步失败（含原文在预览后又被改过）都整次回滚，不会留下半份新笔记或只改了一半的引用。
 * 正文改动走与编辑器保存相同的提交入口（版本与修订校验、引用索引和图片归属同事务更新），各记一条操作记录；
 * 事务提交后再广播文档变化，打开着的标签按远端变化合并。
 */
export function extractMarkdownBlocks(
  db: Database.Database,
  input: unknown,
  { workspace, publisher }: ExtractionPorts,
): MarkdownBlockExtractionResult {
  const request = MarkdownBlockExtractionCommitSchema.parse(input);
  const store = createMarkdownDocumentStore(db);
  const revisions = new PendingRevisionApplyService(store);
  const updated: Updated[] = [];

  const commit = (body: MarkdownBody, baseline: unknown) => {
    const committed = revisions.commitEditorBaseline({
      documentId: body.identity.id,
      expectedVersionNumber: body.versionNumber,
      expectedPending: body.pendings.map(pending => ({ id: pending.id, revision: pending.revision })),
      baseline,
    }, (before, after) => recordScopedDocumentAction(db, {
      projectId: request.projectId, documentId: body.identity.id, documentType: body.identity.nodeType, action: 'update',
      beforeRef: String(before), afterRef: String(after),
    }));
    updated.push({ body, versionNumber: committed.versionNumber });
  };

  const result = createWorkspaceWriteTransaction(db, (): MarkdownBlockExtractionResult => {
    const source = readExtractionSource(db, store, request);
    if (!source) return { status: 'unavailable' };
    // 预览之后原文又被改过（Agent 写入、别的窗口保存）：说明文字和计数都可能不对了，要用户按最新内容再确认。
    if (!isMarkdownRevisionExpectationCurrent(request, source.versionNumber, source.pendings)) return { status: 'changed' };
    const state = readExtractionState(db, store, request, source);
    if (state.status !== 'ready') return state;
    if (request.parentFolderId !== null && !workspace.listFolderIds(request.projectId).includes(request.parentFolderId)) {
      return { status: 'folder_unavailable' };
    }
    // 名字是用户填的，重名时不自动加序号：让用户自己改。先换成最终名称再比较，否则“A/B”会被误报成重名。
    const name = normalizeWorkspaceNodeName(request.name);
    if (workspace.createAvailableSiblingName({ projectId: request.projectId, parentId: request.parentFolderId, desiredName: name }) !== name) {
      return { status: 'name_taken' };
    }

    const documentId = workspace.createMarkdownNode({ projectId: request.projectId, parentId: request.parentFolderId, name });
    const split = splitBlockExtraction(source.content, {
      sourceDocumentId: source.identity.id, newDocumentId: documentId, blockIds: state.selection.blockIds, keep: request.keep,
    }, IDENTITIES);
    store.createDocument(documentId, split.note);
    recordScopedDocumentAction(db, { projectId: request.projectId, documentId, documentType: 'document', action: 'create' });
    commit(source, split.source);
    // 段落连同批注搬去了新笔记，不是没了：原文里不留“内容已删除”的那一份。
    openDocumentCommentTable(db, source.identity.id).discard(state.selection.annotationIds);
    for (const body of state.referencing) {
      const retargeted = retargetExtractedBlockReferences(body.content, split.retarget, IDENTITIES.referenceId);
      if (retargeted) commit(body, retargeted);
    }
    return { status: 'extracted', documentId };
  })();

  if (result.status === 'extracted') {
    for (const { body, versionNumber } of updated) {
      publisher.publish(createWorkspaceDocumentUpdatedEvent({
        node: { id: body.identity.id, project_id: body.identity.projectId, type: body.identity.nodeType },
        mutationKind: 'version', versionNumber, source: 'user',
      }));
    }
  }
  return result;
}

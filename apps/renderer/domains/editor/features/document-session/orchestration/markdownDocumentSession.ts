import { onNextFrame } from '@linnya/renderer-ui';
import type { Editor } from '@tiptap/core';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import { readSnapshot } from './openingSnapshot';
import { createUserFacingMessage, MarkdownRevisionSnapshotSchema, type MarkdownRevisionCommit, type MarkdownRevisionSnapshot } from '@app/schemas';
import { commentFailureMessageKey } from '@/domains/comments';
import { workspaceGateway } from '../../../../../shared/ipc/workspaceGateway';
import {
  applyDetachedChanges, followDocumentVersion, mergeAnnotationsOnly, publishEditorComments, rebaseAnnotatedDocument,
  showMergedAnnotations, withdrawEditorComments, withDecidedAnnotationQuotes, writeBackAnnotationQuotes, type RebasedDocument,
} from '../../Annotation/runtime';
import { readAcceptedDocument, replaceRevisionRoots, useRevisionStore } from '../../Revision/runtime';
import { DEFAULT_VIRTUAL_ROOT_BLOCK_THRESHOLD, initializePlaceholderHeight } from '../../RenderVirtualization';
import { applySavedRoots, readRootEdit, readStoredDecision } from '../functions/readRootEdit';
import { serializeEditorMutation } from '../../../shared/orchestration/serializeEditorMutation';
import { parseEditorDocumentJson } from '../../../functions/parseEditorDocumentJson';
import { DocumentRebaseConflictError } from '../../../functions/rebaseEditorDocument';
import { loadParsedDocumentAtomically } from '../../../services/editorDocumentStateLoader';
import { bindDocumentSession, getDocumentSession, unbindDocumentSession, setDocumentSnapshot } from '../store/documentSessions';
import type { MarkdownDocumentSession, MarkdownDocumentSessionPorts, MarkdownSessionSnapshot } from '../definitions/documentSession';
import { DocumentOperationFailedError } from '../definitions/documentOperationFailedError';
import { readReadingPosition } from '../store/readingPositions';
import { useBlockHistoryState } from '../../BlockHistory/store/useBlockHistoryStore';
import { rememberReadingPosition } from './readingPosition';

function isCurrent(editor: Editor, session: MarkdownDocumentSession): boolean {
  return !editor.isDestroyed && getDocumentSession(editor) === session;
}
type PendingSnapshot = Pick<MarkdownRevisionSnapshot, 'pendingRevisions'>;
function samePending(left: PendingSnapshot, right: PendingSnapshot): boolean {
  const revisions = new Map(left.pendingRevisions.map(item => [item.id, item.revision]));
  return revisions.size === right.pendingRevisions.length && right.pendingRevisions.every(item => revisions.get(item.id) === item.revision);
}
async function installSnapshot(editor: Editor, session: MarkdownDocumentSession, snapshot: Omit<MarkdownSessionSnapshot, 'baseline'>,
  baseline: ProseMirrorNode, local: ProseMirrorNode = baseline): Promise<void> {
  // 远端基线已严格校验。三方合并生成的新树仍须通过同一校验，失败时不触碰当前视图。
  const document = local === baseline ? baseline : parseEditorDocumentJson(local.toJSON(), editor.schema);
  const revision = useRevisionStore(editor);
  if (session.snapshot) {
    // 同一会话的更新算成事务落到当前编辑器：光标、焦点、撤销历史、进行中的写作和已装入的段落都随事务映射。
    revision.updateDocument(document, snapshot.pendingRevisions, session.prepareUpdate);
    setDocumentSnapshot(session, snapshot, baseline);
    await revision.projectPendingSnapshot();
  } else {
    const position = readReadingPosition(session.documentId);
    // 旧高度可以引导首屏定位。版次变化后必须允许本次实测替换旧估值。
    const previous = document.childCount >= DEFAULT_VIRTUAL_ROOT_BLOCK_THRESHOLD ? position?.placeholder : undefined;
    initializePlaceholderHeight(editor, editor.view.dom, previous?.height,
      previous?.versionNumber === snapshot.versionNumber ? previous.layout : undefined);
    session.loadBaseline(document, { initialBlockId: position?.topBlockId });
    setDocumentSnapshot(session, snapshot, baseline);
    await revision.installPendingSnapshot(snapshot.pendingRevisions);
  }
  if (isCurrent(editor, session)) {
    publishEditorComments(editor, session.documentId, { versionNumber: snapshot.versionNumber, save: session.saveComments });
    session.setDirty(!local.eq(baseline));
    session.onSnapshotInstalled();
    editor.eventBus?.emit('file-content-loaded');
    editor.eventBus?.emit('pending-revisions-loaded');
  }
}

/** 每次打开都创建新身份，即使 A→B→A 复用同一 Editor，旧响应也不再属于当前会话。 */
export function beginMarkdownDocumentSession(editor: Editor, documentId: string,
  ports: MarkdownDocumentSessionPorts): MarkdownDocumentSession {
  const session: MarkdownDocumentSession = { documentId, setDirty: ports.setDirty, reportError: ports.reportError,
    onOperationSucceeded: operation => {
      // 段落没了的评论不在正文里，跟上别处存的版本后要向后端再读一次；自己存的不用。
      if (session.snapshot) followDocumentVersion(editor, session.snapshot.versionNumber, operation !== 'refresh');
      ports.onOperationSucceeded?.(operation);
    },
    saveComments: ports.saveComments,
    onSnapshotInstalled: ports.onSnapshotInstalled ?? (() => {}),
    loadBaseline: ports.loadBaseline ?? (doc => { loadParsedDocumentAtomically(editor, doc); }),
    prepareUpdate: ports.prepareUpdate ?? (() => {}),
    snapshot: null };
  withdrawEditorComments(editor);
  bindDocumentSession(editor, session);
  useRevisionStore(editor).bindCommit(async (decision, draft, acceptedRoots) => {
    try { await commitMarkdownDocument(editor, session, 'explicit', decision, draft, acceptedRoots); }
    catch (error) { session.reportError(error, 'commit'); throw error; }
  });
  return session;
}

/** 已校验的长文等待一次绘制机会。窗口最小化会停帧，不能让后续导航一直堵在会话队列里。 */
function waitForMountFrame(signal: AbortSignal): Promise<void> {
  return new Promise(resolve => {
    const finish = () => {
      cancelFrame();
      signal.removeEventListener('abort', finish);
      document.removeEventListener('visibilitychange', finish);
      resolve();
    };
    const cancelFrame = onNextFrame(finish);
    signal.addEventListener('abort', finish);
    document.addEventListener('visibilitychange', finish);
  });
}

export async function loadMarkdownDocumentSession(editor: Editor, session: MarkdownDocumentSession,
  throwIfCancelled?: () => void, openSignal?: AbortSignal): Promise<boolean> {
  return serializeEditorMutation(editor, async () => {
    throwIfCancelled?.();
    if (!isCurrent(editor, session)) return false;
    const { content, ...snapshot } = await readSnapshot(session.documentId, openSignal);
    throwIfCancelled?.();
    if (openSignal?.aborted || !isCurrent(editor, session)) return false;
    const parsed = parseEditorDocumentJson(content, editor.schema);
    // 校验和挂载分别占用一段主线程。只在可见的长文导航中让出一帧，保持整次安装在同一串行队列内。
    if (openSignal && parsed.childCount >= DEFAULT_VIRTUAL_ROOT_BLOCK_THRESHOLD && !document.hidden) {
      await waitForMountFrame(openSignal);
      throwIfCancelled?.();
      if (openSignal.aborted || !isCurrent(editor, session)) return false;
    }
    await installSnapshot(editor, session, snapshot, parsed);
    return isCurrent(editor, session);
  }).catch(error => {
    if (isCurrent(editor, session)) unbindDocumentSession(editor, session.documentId);
    throw error;
  });
}

/** 装好合并的结果；段落在别处没了、本地还没存的评论改动随后写进评论表。 */
async function installRebased(editor: Editor, session: MarkdownDocumentSession, snapshot: Omit<MarkdownSessionSnapshot, 'baseline'>,
  baseline: ProseMirrorNode, rebased: RebasedDocument): Promise<void> {
  await installSnapshot(editor, session, snapshot, baseline, rebased.document);
  const failure = isCurrent(editor, session) ? await applyDetachedChanges(editor, rebased.detachedChanges) : null;
  if (failure) session.reportError(
    new DocumentOperationFailedError(failure, createUserFacingMessage(commentFailureMessageKey(failure))), 'refresh');
}

/**
 * 正文合不起来时，评论照样同步，正文留着用户的草稿，冲突由调用方报告。
 *
 * `save` 时把本地的评论随别处的正文存成新版本。会话仍停在原来的正文版本上：正文基线不变，
 * 下次保存或刷新会重新判断冲突，不会拿本地正文盖掉别处的。
 */
async function syncCommentsBesideConflict(editor: Editor, session: MarkdownDocumentSession,
  latest: MarkdownRevisionSnapshot, remote: ProseMirrorNode, save: boolean): Promise<void> {
  const expected = session.snapshot;
  if (!expected) return;
  const merge = (doc: ProseMirrorNode) => mergeAnnotationsOnly(expected.baseline, useRevisionStore(editor).readBaseline(), doc);
  let merged = merge(remote);
  if (save && !merged.stored.eq(remote)) {
    const response = await workspaceGateway['commit-markdown-revision']({
      documentId: session.documentId, expectedVersionNumber: latest.versionNumber,
      expectedPending: latest.pendingRevisions.map(({ id, revision }) => ({ id, revision })),
      baseline: merged.stored.toJSON(),
    });
    if (!response.success) throw new DocumentOperationFailedError(response.error, response.userMessage, response.code);
    if (!isCurrent(editor, session)) return;
    const committed = MarkdownRevisionSnapshotSchema.parse(response.data);
    // 等结果时用户可能又写了评论，按存下的那份再合一次。
    merged = merge(parseEditorDocumentJson(committed.content, editor.schema));
  }
  showMergedAnnotations(editor, merged.shown);
  setDocumentSnapshot(session, expected, merged.baseline);
}

/** 本地草稿合到别处的正文上；正文合不起来时先把评论同步好，再把冲突抛给调用方。 */
async function rebaseDraft(session: MarkdownDocumentSession, local: ProseMirrorNode, remote: ProseMirrorNode,
  syncComments: () => Promise<void>): Promise<RebasedDocument> {
  if (!session.snapshot) throw new Error('当前文档会话已关闭');
  try {
    return rebaseAnnotatedDocument(session.snapshot.baseline, local, remote);
  } catch (error) {
    if (error instanceof DocumentRebaseConflictError) await syncComments();
    throw error;
  }
}

/**
 * 用户正在用输入法组字时，等这次组字结束再同步：显示修改建议会临时锁定编辑，组到一半的拼音会被直接留在正文里。
 * 在进队列之前等，保存等其他操作不用跟着等。
 */
async function waitForCompositionEnd(editor: Editor): Promise<void> {
  if (!editor.view.composing) return;
  await new Promise<void>(resolve => {
    const finish = () => {
      editor.view.dom.removeEventListener('compositionend', finish);
      editor.off('destroy', finish);
      resolve();
    };
    editor.view.dom.addEventListener('compositionend', finish);
    editor.on('destroy', finish);
  });
}

/** 把数据库的最新快照同步进当前会话，返回同步后的正文版本；会话已切换时返回 null，失败时抛错。 */
export async function syncMarkdownDocumentSession(editor: Editor, documentId: string, mutationId?: string): Promise<number | null> {
  const session = getDocumentSession(editor);
  if (!session || session.documentId !== documentId) return null;
  await waitForCompositionEnd(editor);
  return serializeEditorMutation(editor, async () => {
    if (!isCurrent(editor, session) || !session.snapshot) return null;
    // 仅跳过已安装的这一次提交回声。同版本的其他事件仍可能带来新的 Pending。
    if (mutationId && session.snapshot.mutationId === mutationId) return session.snapshot.versionNumber;
    const snapshot = await readSnapshot(documentId);
    if (!isCurrent(editor, session)) return null;
    if (snapshot.versionNumber !== session.snapshot.versionNumber || !samePending(snapshot, session.snapshot)) {
      const remote = parseEditorDocumentJson(snapshot.content, editor.schema);
      const revision = useRevisionStore(editor), { baseline } = session.snapshot;
      // 合并后可能整块替换某一段：先记下批注现在指的字，换掉以后才找得回来。没有本地编辑时不写，免得无故变成未保存。
      if (!revision.readBaseline().eq(baseline)) writeBackAnnotationQuotes(editor, revision.readBaseline());
      const rebased = await rebaseDraft(session, revision.readBaseline(), remote,
        () => syncCommentsBesideConflict(editor, session, snapshot, remote, false));
      revision.assertInsertionsUnedited(rebased.document, snapshot.pendingRevisions);
      await installRebased(editor, session, snapshot, remote, rebased);
    }
    if (!isCurrent(editor, session)) return null;
    // 恢复读取后即使快照未变，也已确认本地基线有效。
    session.onOperationSucceeded?.('refresh');
    return snapshot.versionNumber;
  });
}

/** 数据库变更通知的刷新入口：失败经会话的通知端口告诉用户，不向调用方抛错。 */
export async function refreshMarkdownDocumentSession(editor: Editor, documentId: string, mutationId?: string): Promise<void> {
  const session = getDocumentSession(editor);
  await syncMarkdownDocumentSession(editor, documentId, mutationId).catch(error => {
    console.error('[MarkdownDocumentSession] 刷新未安装', { documentId, version: session?.snapshot?.versionNumber, error });
    if (session && isCurrent(editor, session)) session.reportError(error, 'refresh');
  });
}

type MarkdownSaveIntent = 'explicit' | 'if-changed';

/** 只有过期回执允许转入完整合并。请求失败时不能猜测是否已经写入。 */
async function saveRootEdit(editor: Editor, session: MarkdownDocumentSession, intent: MarkdownSaveIntent): Promise<boolean> {
  const expected = session.snapshot;
  if (!expected || expected.pendingRevisions.length) return false;
  const revision = useRevisionStore(editor);
  const local = revision.readBaseline();
  // 前一个排队的保存可能刚写入了已撤销的改动。只与此刻的基线比较，不能用入队时的快照。
  if (intent === 'if-changed' && !session.saveFailed && local.eq(expected.baseline)) {
    session.setDirty(false);
    session.onOperationSucceeded?.('save');
    return true;
  }
  if (expected.baseline.childCount < DEFAULT_VIRTUAL_ROOT_BLOCK_THRESHOLD) return false;
  const edit = readRootEdit(session.documentId, expected, local);
  if (!edit) return false;
  const response = await workspaceGateway.commitMarkdownRootEdit(edit);
  if (!response.success) throw new DocumentOperationFailedError(response.error, response.userMessage, response.code);
  if (!isCurrent(editor, session)) throw new Error('当前文档会话已关闭');
  if (response.data.status === 'stale') return false;

  // 用落库后的规范块推进基线，其余不可变节点继续共享。保存期间的新输入必须保留为 dirty。
  const committed = applySavedRoots(local, edit, response.data.roots);
  const snapshot = { versionNumber: response.data.versionNumber, pendingRevisions: [], mutationId: response.data.mutationId };
  const current = revision.readBaseline();
  if (committed === local) {
    setDocumentSnapshot(session, snapshot, local);
    session.setDirty(!current.eq(local));
  } else {
    await installRebased(editor, session, snapshot, committed, rebaseAnnotatedDocument(local, current, committed));
  }
  if (isCurrent(editor, session)) session.onOperationSucceeded?.('save');
  return true;
}

async function commitMarkdownDocument(editor: Editor, session: MarkdownDocumentSession, intent: MarkdownSaveIntent,
  decision?: MarkdownRevisionCommit['decision'], draft?: ProseMirrorNode,
  acceptedRoots?: ReadonlyMap<string, ProseMirrorNode>): Promise<void> {
  const expected = session.snapshot;
  const requestedDocument = editor.state.doc;
  await serializeEditorMutation(editor, async () => {
    if (!isCurrent(editor, session) || !expected || !session.snapshot) throw new Error('当前文档会话已关闭');
    if (decision && (session.snapshot !== expected || (draft && editor.state.doc !== requestedDocument))) {
      throw new Error('待处理修订已刷新，请查看最新内容后重试。');
    }
    const editable = editor.isEditable;
    if (decision) editor.setEditable(false, false);
    try {
      if (!decision) writeBackAnnotationQuotes(editor, useRevisionStore(editor).readBaseline());
      if (!decision && !draft && !acceptedRoots && await saveRootEdit(editor, session, intent)) return;
      // 保存可以合并尚未显示的独立远端编辑；决策必须严格针对用户看见的那份 Pending。
      const latest = decision ? null : await readSnapshot(session.documentId);
      if (!isCurrent(editor, session)) throw new Error('当前文档会话已关闭');
      const snapshot = latest ?? expected;
      const remote = latest ? parseEditorDocumentJson(latest.content, editor.schema) : expected.baseline;
      const revision = useRevisionStore(editor);
      const capturedLocal = revision.readBaseline();
      const read = draft ? revision.readBaseline(draft) : capturedLocal;
      const local = acceptedRoots ? replaceRevisionRoots(read, acceptedRoots) : read;
      const merged = await rebaseDraft(session, local, remote,
        async () => { if (latest) await syncCommentsBesideConflict(editor, session, latest, remote, true); });
      const baseline = decision ? withDecidedAnnotationQuotes(editor, merged.document,
        () => decision.mode === 'accept' ? readAcceptedDocument(editor, local, decision.blockId) : local) : merged.document;
      // 远端已有别的变化时，提交后要装上新快照。装不了就不要先提交，免得只完成一半。
      // 处理修订不用查：这一块的输入随决定保存或放弃，其他建议没有变，原样留在屏幕上。
      if (!decision && (session.snapshot.versionNumber !== snapshot.versionNumber || !samePending(session.snapshot, snapshot))) {
        revision.assertInsertionsUnedited(baseline, snapshot.pendingRevisions);
      }
      const expectation = {
        documentId: session.documentId, expectedVersionNumber: snapshot.versionNumber,
        expectedPending: snapshot.pendingRevisions.map(({ id, revision }) => ({ id, revision })),
      };
      // 以完成本地合并和批注回写的正文为准，脏标志或版本号都不足以证明没有未存的输入。
      const stored = !session.saveFailed && baseline.childCount >= DEFAULT_VIRTUAL_ROOT_BLOCK_THRESHOLD
        ? readStoredDecision(expectation, expected, baseline, decision) : null;
      const response = await workspaceGateway['commit-markdown-revision'](
        stored ?? { ...expectation, baseline: baseline.toJSON(), ...(decision ? { decision } : {}) });
      // 保留后端给出的用户消息：如正文里有指向已删除或其他项目文档的引用，保存入口据此告诉用户怎么修。
      if (!response.success) throw new DocumentOperationFailedError(response.error, response.userMessage, response.code);
      if (!isCurrent(editor, session)) return;
      const committed = MarkdownRevisionSnapshotSchema.parse(response.data);
      const committedBaseline = parseEditorDocumentJson(committed.content, editor.schema);
      const currentLocal = revision.readBaseline();
      const next = rebaseAnnotatedDocument(capturedLocal, currentLocal, committedBaseline);
      if (!decision && samePending(expected, committed) && committedBaseline.eq(local)) {
        // 普通自动保存只推进数据库快照，保留光标、撤销栈和请求期间的新输入。
        setDocumentSnapshot(session, committed, committedBaseline);
        session.setDirty(!currentLocal.eq(committedBaseline));
      } else {
        // 请求期间仍可输入，安装前再确认一次；正文已经保存，草稿留在屏幕上。
        if (!decision) revision.assertInsertionsUnedited(next.document, committed.pendingRevisions);
        await installRebased(editor, session, committed, committedBaseline,
          { document: next.document, detachedChanges: [...merged.detachedChanges, ...next.detachedChanges] });
      }
      if (isCurrent(editor, session)) session.onOperationSucceeded?.(decision ? 'commit' : 'save');
    } catch (error) {
      session.saveFailed = true;
      console.error('[MarkdownDocumentSession] 提交未完成', { documentId: session.documentId,
        expectedVersion: expected.versionNumber, pendingCount: expected.pendingRevisions.length, mode: decision?.mode, error });
      throw error;
    } finally {
      if (decision && !editor.isDestroyed) editor.setEditable(editable, false);
    }
  });
}

export async function saveMarkdownDocumentSession(
  editor: Editor, documentId: string, intent: MarkdownSaveIntent = 'explicit',
): Promise<void> {
  const session = getDocumentSession(editor);
  if (!session || session.documentId !== documentId) throw new Error('文档会话不匹配，无法保存');
  await commitMarkdownDocument(editor, session, intent);
}

export async function closeMarkdownDocumentSession(editor: Editor, documentId: string): Promise<void> {
  // 先记下阅读位置：关闭时屏幕上还是这篇，回到这篇时据此恢复。
  const session = getDocumentSession(editor);
  if (session?.documentId === documentId) {
    rememberReadingPosition(editor, documentId, session.snapshot?.versionNumber);
    withdrawEditorComments(editor);
    // 失焦留到 Vue 换页时，会在移除焦点节点前重算整篇旧文档的样式。
    // 只释放已结束会话的正文焦点，保留组字和题注等独立输入控件的处理时机。
    if (!editor.isDestroyed && !editor.view.composing) {
      const { dom } = editor.view;
      if (dom.ownerDocument.activeElement === dom) dom.blur();
    }
  }
  unbindDocumentSession(editor, documentId);
  // 块历史的内存状态按文档保存，文档会话关闭时释放该文档这一份，避免跨文档一直累积。
  useBlockHistoryState().clearDocumentBlockHistory(documentId);
  await serializeEditorMutation(editor, async () => {
    if (!getDocumentSession(editor)) useRevisionStore(editor).clearAllRevisions();
  });
}

import type { Editor } from '@tiptap/core';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import { readSnapshot } from './openingSnapshot';
import { MarkdownRevisionSnapshotSchema, type MarkdownRevisionCommit, type MarkdownRevisionSnapshot } from '@app/schemas';
import { workspaceGateway } from '../../../../../shared/ipc/workspaceGateway';
import { appendCommittedAnnotations, readAddedAnnotations } from '../../Annotation/runtime';
import { replaceRevisionRoots, useRevisionStore } from '../../Revision/runtime';
import { DEFAULT_VIRTUAL_ROOT_BLOCK_THRESHOLD } from '../../RenderVirtualization';
import { applySavedRoots, readRootEdit } from '../functions/readRootEdit';
import { serializeEditorMutation } from '../../../shared/orchestration/serializeEditorMutation';
import { parseEditorDocumentJson } from '../../../functions/parseEditorDocumentJson';
import { rebaseEditorDocument } from '../../../functions/rebaseEditorDocument';
import { loadParsedDocumentAtomically } from '../../../services/editorDocumentStateLoader';
import { markRemoteDocumentTransaction } from '../../../core/transactions/editorTransactionMeta';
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
    session.loadBaseline(document, { initialBlockId: readReadingPosition(session.documentId)?.topBlockId });
    setDocumentSnapshot(session, snapshot, baseline);
    await revision.installPendingSnapshot(snapshot.pendingRevisions);
  }
  if (isCurrent(editor, session)) {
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
    onOperationSucceeded: ports.onOperationSucceeded,
    onSnapshotInstalled: ports.onSnapshotInstalled ?? (() => {}),
    loadBaseline: ports.loadBaseline ?? (doc => { loadParsedDocumentAtomically(editor, doc); }),
    prepareUpdate: ports.prepareUpdate ?? (() => {}),
    snapshot: null };
  bindDocumentSession(editor, session);
  useRevisionStore(editor).bindCommit(async (decision, draft, acceptedRoots) => {
    try { await commitMarkdownDocument(editor, session, decision, draft, acceptedRoots); }
    catch (error) { session.reportError(error, 'commit'); throw error; }
  });
  return session;
}

export async function loadMarkdownDocumentSession(editor: Editor, session: MarkdownDocumentSession,
  throwIfCancelled?: () => void, openSignal?: AbortSignal): Promise<boolean> {
  return serializeEditorMutation(editor, async () => {
    throwIfCancelled?.();
    if (!isCurrent(editor, session)) return false;
    const snapshot = await readSnapshot(session.documentId, openSignal);
    throwIfCancelled?.();
    if (!isCurrent(editor, session)) return false;
    const parsed = parseEditorDocumentJson(snapshot.content, editor.schema);
    await installSnapshot(editor, session, snapshot, parsed);
    return isCurrent(editor, session);
  }).catch(error => {
    if (isCurrent(editor, session)) unbindDocumentSession(editor, session.documentId);
    throw error;
  });
}

/**
 * 远端只多了批注（如文档审阅）时，追加到本地并推进合并基线；还有其他变化时返回 false，由调用方合并。
 *
 * 追加与推进基线必须一起完成：否则用户随后删除这条批注或所在段落，保存时会被当成与远端冲突，或把批注带回来。
 */
function installAddedAnnotations(editor: Editor, session: MarkdownDocumentSession,
  snapshot: MarkdownRevisionSnapshot, remote: ProseMirrorNode): boolean {
  if (!session.snapshot || !samePending(snapshot, session.snapshot)) return false;
  const added = readAddedAnnotations(session.snapshot.baseline, remote);
  if (!added) return false;
  if (added.length > 0) {
    // 光标、撤销历史和批注草稿都保留。
    editor.view.dispatch(markRemoteDocumentTransaction(appendCommittedAnnotations(editor.state.tr, added)));
  }
  setDocumentSnapshot(session, snapshot, remote);
  session.setDirty(!useRevisionStore(editor).readBaseline().eq(remote));
  return true;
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
      if (!installAddedAnnotations(editor, session, snapshot, remote)) {
        const revision = useRevisionStore(editor);
        const local = rebaseEditorDocument(session.snapshot.baseline, revision.readBaseline(), remote);
        revision.assertInsertionsUnedited(local, snapshot.pendingRevisions);
        await installSnapshot(editor, session, snapshot, remote, local);
      }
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

/** 只有过期回执允许转入完整合并。请求失败时不能猜测是否已经写入。 */
async function saveRootEdit(editor: Editor, session: MarkdownDocumentSession): Promise<boolean> {
  const expected = session.snapshot;
  if (!expected || expected.pendingRevisions.length || expected.baseline.childCount < DEFAULT_VIRTUAL_ROOT_BLOCK_THRESHOLD) return false;
  const revision = useRevisionStore(editor);
  const local = revision.readBaseline();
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
    await installSnapshot(editor, session, snapshot, committed, rebaseEditorDocument(local, current, committed));
  }
  if (isCurrent(editor, session)) session.onOperationSucceeded?.('save');
  return true;
}

async function commitMarkdownDocument(editor: Editor, session: MarkdownDocumentSession,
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
      if (!decision && !draft && !acceptedRoots && await saveRootEdit(editor, session)) return;
      // 保存可以合并尚未显示的独立远端编辑；决策必须严格针对用户看见的那份 Pending。
      const latest = decision ? null : await readSnapshot(session.documentId);
      if (!isCurrent(editor, session)) throw new Error('当前文档会话已关闭');
      const snapshot = latest ?? expected;
      const remote = latest ? parseEditorDocumentJson(latest.content, editor.schema) : expected.baseline;
      // 保存可能先于审阅的段后同步执行，先接收已落库的批注，避免误报冲突或重建编辑器。
      if (latest && latest.versionNumber !== expected.versionNumber) {
        installAddedAnnotations(editor, session, latest, remote);
      }
      const revision = useRevisionStore(editor);
      const capturedLocal = revision.readBaseline();
      const read = draft ? revision.readBaseline(draft) : capturedLocal;
      const local = acceptedRoots ? replaceRevisionRoots(read, acceptedRoots) : read;
      const baseline = rebaseEditorDocument(session.snapshot.baseline, local, remote);
      // 远端已有别的变化时，提交后要装上新快照。装不了就不要先提交，免得只完成一半。
      // 处理修订不用查：这一块的输入随决定保存或放弃，其他建议没有变，原样留在屏幕上。
      if (!decision && (session.snapshot.versionNumber !== snapshot.versionNumber || !samePending(session.snapshot, snapshot))) {
        revision.assertInsertionsUnedited(baseline, snapshot.pendingRevisions);
      }
      const response = await workspaceGateway['commit-markdown-revision']({
        documentId: session.documentId, expectedVersionNumber: snapshot.versionNumber,
        expectedPending: snapshot.pendingRevisions.map(({ id, revision }) => ({ id, revision })),
        baseline: baseline.toJSON(), ...(decision ? { decision } : {}),
      });
      // 保留后端给出的用户消息：如正文里有指向已删除或其他项目文档的引用，保存入口据此告诉用户怎么修。
      if (!response.success) throw new DocumentOperationFailedError(response.error, response.userMessage, response.code);
      if (!isCurrent(editor, session)) return;
      const committed = MarkdownRevisionSnapshotSchema.parse(response.data);
      const committedBaseline = parseEditorDocumentJson(committed.content, editor.schema);
      const currentLocal = revision.readBaseline();
      const next = rebaseEditorDocument(capturedLocal, currentLocal, committedBaseline);
      if (!decision && samePending(expected, committed) && committedBaseline.eq(local)) {
        // 普通自动保存只推进数据库快照，保留光标、撤销栈和请求期间的新输入。
        setDocumentSnapshot(session, committed, committedBaseline);
        session.setDirty(!currentLocal.eq(committedBaseline));
      } else {
        // 请求期间仍可输入，安装前再确认一次；正文已经保存，草稿留在屏幕上。
        if (!decision) revision.assertInsertionsUnedited(next, committed.pendingRevisions);
        await installSnapshot(editor, session, committed, committedBaseline, next);
      }
      if (isCurrent(editor, session)) session.onOperationSucceeded?.(decision ? 'commit' : 'save');
    } catch (error) {
      console.error('[MarkdownDocumentSession] 提交未完成', { documentId: session.documentId,
        expectedVersion: expected.versionNumber, pendingCount: expected.pendingRevisions.length, mode: decision?.mode, error });
      throw error;
    } finally {
      if (decision && !editor.isDestroyed) editor.setEditable(editable, false);
    }
  });
}

export async function saveMarkdownDocumentSession(editor: Editor, documentId: string): Promise<void> {
  const session = getDocumentSession(editor);
  if (!session || session.documentId !== documentId) throw new Error('文档会话不匹配，无法保存');
  await commitMarkdownDocument(editor, session);
}

export async function closeMarkdownDocumentSession(editor: Editor, documentId: string): Promise<void> {
  // 先记下阅读位置：关闭时屏幕上还是这篇，回到这篇时据此恢复。
  if (getDocumentSession(editor)?.documentId === documentId) rememberReadingPosition(editor, documentId);
  unbindDocumentSession(editor, documentId);
  // 块历史的内存状态按文档保存，文档会话关闭时释放该文档这一份，避免跨文档一直累积。
  useBlockHistoryState().clearDocumentBlockHistory(documentId);
  await serializeEditorMutation(editor, async () => {
    if (!getDocumentSession(editor)) useRevisionStore(editor).clearAllRevisions();
  });
}

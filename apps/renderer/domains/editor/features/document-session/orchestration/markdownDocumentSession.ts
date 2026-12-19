import type { Editor } from '@tiptap/core';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import { MarkdownRevisionSnapshotSchema, type MarkdownRevisionCommit, type MarkdownRevisionSnapshot } from '@app/schemas';
import { workspaceGateway } from '../../../../../shared/ipc/workspaceGateway';
import { appendCommittedAnnotations, readAddedAnnotations } from '../../Annotation/runtime';
import { replaceRevisionRoots, useRevisionStore } from '../../Revision/runtime';
import { serializeEditorMutation } from '../../../shared/orchestration/serializeEditorMutation';
import { parseEditorDocumentJson } from '../../../functions/parseEditorDocumentJson';
import { rebaseEditorDocument } from '../../../functions/rebaseEditorDocument';
import { loadDocumentJsonAtomically } from '../../../services/editorDocumentStateLoader';
import { alignSelectionAfterProjection, prepareEditorStateForDocumentReload } from '../../../services/editorDocumentReloadState';
import { bindDocumentSession, getDocumentSession, unbindDocumentSession, setDocumentSnapshot } from '../store/documentSessions';
import type { MarkdownDocumentSession, MarkdownDocumentSessionPorts } from '../definitions/documentSession';
import { DocumentOperationFailedError } from '../definitions/documentOperationFailedError';
import { rememberReadingPosition } from './readingPosition';

function isCurrent(editor: Editor, session: MarkdownDocumentSession): boolean {
  return !editor.isDestroyed && getDocumentSession(editor) === session;
}
function samePending(left: MarkdownRevisionSnapshot, right: MarkdownRevisionSnapshot): boolean {
  const revisions = new Map(left.pendingRevisions.map(item => [item.id, item.revision]));
  return revisions.size === right.pendingRevisions.length && right.pendingRevisions.every(item => revisions.get(item.id) === item.revision);
}
async function readSnapshot(documentId: string): Promise<MarkdownRevisionSnapshot> {
  const response = await workspaceGateway['read-document']({ documentId });
  // 保留后端给出的用户消息，打开入口据此说明是读取错误还是格式错误。
  if (!response.success) throw new DocumentOperationFailedError(response.error, response.userMessage);
  return MarkdownRevisionSnapshotSchema.parse(response.data);
}
async function installSnapshot(editor: Editor, session: MarkdownDocumentSession, snapshot: MarkdownRevisionSnapshot,
  local: ProseMirrorNode, preparsedBaseline?: ProseMirrorNode): Promise<void> {
  const baseline = preparsedBaseline ?? parseEditorDocumentJson(snapshot.content, editor.schema);
  // 同一会话已有快照时才接回光标和进行中的写作；首次打开和切换文档从初始状态开始。
  const isReload = session.snapshot !== null;
  const previousState = editor.state;
  session.loadBaseline(local, { isReload });
  setDocumentSnapshot(session, snapshot, baseline);
  await useRevisionStore(editor).installPendingSnapshot(snapshot.pendingRevisions);
  if (isCurrent(editor, session)) {
    const aligned = isReload ? alignSelectionAfterProjection(editor.state, previousState) : null;
    if (aligned) editor.view.dispatch(aligned);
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
    loadBaseline: ports.loadBaseline ?? ((doc, { isReload }) => {
      loadDocumentJsonAtomically(editor, doc.toJSON(), isReload ? {
        keepFocus: true,
        prepareState: (state, { previousState }) => prepareEditorStateForDocumentReload(state, previousState),
      } : {});
    }),
    snapshot: null, baseline: null };
  bindDocumentSession(editor, session);
  useRevisionStore(editor).bindCommit(async (decision, draft, acceptedRoots) => {
    try { await commitMarkdownDocument(editor, session, decision, draft, acceptedRoots); }
    catch (error) { session.reportError(error, 'commit'); throw error; }
  });
  return session;
}

export async function loadMarkdownDocumentSession(editor: Editor, session: MarkdownDocumentSession,
  throwIfCancelled?: () => void): Promise<boolean> {
  return serializeEditorMutation(editor, async () => {
    throwIfCancelled?.();
    if (!isCurrent(editor, session)) return false;
    const snapshot = await readSnapshot(session.documentId);
    throwIfCancelled?.();
    if (!isCurrent(editor, session)) return false;
    const parsed = parseEditorDocumentJson(snapshot.content, editor.schema);
    await installSnapshot(editor, session, snapshot, parsed, parsed);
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
  if (!session.snapshot || !session.baseline || !samePending(snapshot, session.snapshot)) return false;
  const added = readAddedAnnotations(session.baseline, remote);
  if (!added) return false;
  if (added.length > 0) {
    // 批注已经落库：不触发自动保存，也不进入撤销历史。光标、撤销历史和批注草稿都保留。
    editor.view.dispatch(appendCommittedAnnotations(editor.state.tr, added)
      .setMeta('internal', true).setMeta('addToHistory', false));
  }
  setDocumentSnapshot(session, snapshot, remote);
  session.setDirty(!useRevisionStore(editor).readBaseline().eq(remote));
  return true;
}

/** 把数据库的最新快照同步进当前会话，返回同步后的正文版本；会话已切换时返回 null，失败时抛错。 */
export async function syncMarkdownDocumentSession(editor: Editor, documentId: string): Promise<number | null> {
  const session = getDocumentSession(editor);
  if (!session || session.documentId !== documentId) return null;
  return serializeEditorMutation(editor, async () => {
    if (!isCurrent(editor, session) || !session.snapshot || !session.baseline) return null;
    const snapshot = await readSnapshot(documentId);
    if (!isCurrent(editor, session)) return null;
    if (snapshot.versionNumber !== session.snapshot.versionNumber || !samePending(snapshot, session.snapshot)) {
      const remote = parseEditorDocumentJson(snapshot.content, editor.schema);
      if (!installAddedAnnotations(editor, session, snapshot, remote)) {
        useRevisionStore(editor).assertInsertionsUnedited();
        const local = rebaseEditorDocument(session.baseline, useRevisionStore(editor).readBaseline(), remote);
        await installSnapshot(editor, session, snapshot, local, remote);
      }
    }
    if (!isCurrent(editor, session)) return null;
    // 恢复读取后即使快照未变，也已确认本地基线有效。
    session.onOperationSucceeded?.('refresh');
    return snapshot.versionNumber;
  });
}

/** 数据库变更通知的刷新入口：失败经会话的通知端口告诉用户，不向调用方抛错。 */
export async function refreshMarkdownDocumentSession(editor: Editor, documentId: string): Promise<void> {
  const session = getDocumentSession(editor);
  await syncMarkdownDocumentSession(editor, documentId).catch(error => {
    console.error('[MarkdownDocumentSession] 刷新未安装', { documentId, version: session?.snapshot?.versionNumber, error });
    if (session && isCurrent(editor, session)) session.reportError(error, 'refresh');
  });
}

async function commitMarkdownDocument(editor: Editor, session: MarkdownDocumentSession,
  decision?: MarkdownRevisionCommit['decision'], draft?: ProseMirrorNode,
  acceptedRoots?: ReadonlyMap<string, ProseMirrorNode>): Promise<void> {
  const expected = session.snapshot;
  const requestedDocument = editor.state.doc;
  await serializeEditorMutation(editor, async () => {
    if (!isCurrent(editor, session) || !expected || !session.baseline) throw new Error('当前文档会话已关闭');
    if (decision && (session.snapshot !== expected || (draft && editor.state.doc !== requestedDocument))) {
      throw new Error('待处理修订已刷新，请查看最新内容后重试。');
    }
    const editable = editor.isEditable;
    if (decision) editor.setEditable(false, false);
    try {
      // 保存可以合并尚未显示的独立远端编辑；决策必须严格针对用户看见的那份 Pending。
      const snapshot = decision ? expected : await readSnapshot(session.documentId);
      if (!isCurrent(editor, session)) throw new Error('当前文档会话已关闭');
      const remote = parseEditorDocumentJson(snapshot.content, editor.schema);
      // 保存可能先于审阅的段后同步执行，先接收已落库的批注，避免误报冲突或重建编辑器。
      if (!decision && snapshot.versionNumber !== expected.versionNumber) {
        installAddedAnnotations(editor, session, snapshot, remote);
      }
      const revision = useRevisionStore(editor);
      // 处理修订，或远端已有别的变化时，提交后要重装快照。装不了就不要先提交，免得只完成一半。
      if (decision || session.snapshot?.versionNumber !== snapshot.versionNumber || !samePending(session.snapshot, snapshot)) {
        revision.assertInsertionsUnedited(decision);
      }
      const capturedLocal = revision.readBaseline();
      const read = draft ? revision.readBaseline(draft) : capturedLocal;
      const local = acceptedRoots ? replaceRevisionRoots(read, acceptedRoots) : read;
      const baseline = rebaseEditorDocument(session.baseline, local, remote);
      const response = await workspaceGateway['commit-markdown-revision']({
        documentId: session.documentId, expectedVersionNumber: snapshot.versionNumber,
        expectedPending: snapshot.pendingRevisions.map(({ id, revision }) => ({ id, revision })),
        baseline: baseline.toJSON(), ...(decision ? { decision } : {}),
      });
      // 保留后端给出的用户消息：如正文里有指向已删除或其他项目文档的引用，保存入口据此告诉用户怎么修。
      if (!response.success) throw new DocumentOperationFailedError(response.error, response.userMessage);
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
        // 请求期间仍可输入，重装前再确认一次；正文已经保存，草稿留在屏幕上。
        if (!decision) revision.assertInsertionsUnedited();
        await installSnapshot(editor, session, committed, next, committedBaseline);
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
  await serializeEditorMutation(editor, async () => {
    if (!getDocumentSession(editor)) useRevisionStore(editor).clearAllRevisions();
  });
}

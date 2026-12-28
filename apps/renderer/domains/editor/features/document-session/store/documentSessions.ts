import type { Editor } from '@tiptap/core';
import type { MarkdownDocumentSession, MarkdownSessionSnapshot } from '../definitions/documentSession';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';

const sessions = new WeakMap<Editor, MarkdownDocumentSession>();
export const getDocumentSession = (editor: Editor) => sessions.get(editor);
/** 这个编辑器当前打开的是哪篇文档；没有绑定会话（嵌入式编辑器、关闭途中）时为 null。只读，供其他 feature 判断“是不是当前文档”。 */
export const readMarkdownDocumentSessionId = (editor: Editor): string | null => sessions.get(editor)?.documentId ?? null;
export function bindDocumentSession(editor: Editor, session: MarkdownDocumentSession): void { sessions.set(editor, session); }
export function unbindDocumentSession(editor: Editor, documentId: string): void {
  if (sessions.get(editor)?.documentId === documentId) sessions.delete(editor);
}
export function setDocumentSnapshot(session: MarkdownDocumentSession, snapshot: Omit<MarkdownSessionSnapshot, 'baseline'>, baseline: ProseMirrorNode): void {
  session.saveFailed = false;
  session.snapshot = { versionNumber: snapshot.versionNumber, pendingRevisions: snapshot.pendingRevisions, mutationId: snapshot.mutationId, baseline };
}

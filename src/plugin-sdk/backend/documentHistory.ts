import { createMarkdownReadDatabase, readMarkdownSourceKey } from 'src/domains/markdown';
import { getDocumentTypeBackendHook, type DocumentTypeBackendReadDatabase } from './documentTypeBackendHook';
import { readWorkspaceDocumentIdentity, readWorkspaceDocumentLocation } from './workspaceDocumentProjection';

export { planDocumentVersionRetention, DocumentHistoryError } from 'src/domains/document-history';
export type { DocumentHistoryCapability } from '@linnya/plugin-host-contract/backend/documentHistory';

/** 和编辑时的并发检查使用同一份正文身份。改名、移动不应被算成改稿。 */
export function readDocumentSourceKey(db: DocumentTypeBackendReadDatabase, projectId: string, documentId: string) {
  const node = readWorkspaceDocumentIdentity(db, documentId);
  if (!node || node.projectId !== projectId || node.deletedAt !== null) return null;
  if (node.nodeType === 'document') return readMarkdownSourceKey(createMarkdownReadDatabase(db), documentId);
  const hook = getDocumentTypeBackendHook(node.nodeType);
  if (!hook?.readVfsContent) return null;
  const location = readWorkspaceDocumentLocation(db, documentId);
  if (!location) return null;
  const key = hook.readVfsContent({ db, nodeId: documentId, nodeName: node.name, nodePath: location.path })?.metadata?.sourceKey;
  return typeof key === 'string' ? key : null;
}

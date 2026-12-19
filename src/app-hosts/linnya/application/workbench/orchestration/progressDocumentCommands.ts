import { ProgressDocumentUnavailableError, type ProgressDocumentNode, type ProgressDocumentStore } from '../definitions/progressDocument';

/** 指定项目的进展文档，替换原来的。 */
export function designateProgressDocument(
  store: ProgressDocumentStore, input: { readonly projectId: string; readonly documentId: string; readonly at: number },
): ProgressDocumentNode {
  const document = store.findDocument(input.projectId, input.documentId);
  if (!document) throw new ProgressDocumentUnavailableError();
  store.write(input.projectId, document.documentId, input.at);
  return document;
}

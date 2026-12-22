import type { MarkdownDocumentService } from '../../document-storage';
import type { MarkdownEditorDocumentReadResult } from '../definitions/markdownEditorDocument';
import { projectMarkdownEditorPendingRevisions } from '../../pending-revisions';

export async function readMarkdownEditorDocument(params: {
  readonly documentId: string;
  readonly documentStore: MarkdownDocumentService;
}): Promise<MarkdownEditorDocumentReadResult> {
  const { content, versionNumber, pendings } = await params.documentStore.openEditorSnapshot(params.documentId);
  return { content, versionNumber, pendingRevisions: projectMarkdownEditorPendingRevisions(pendings) };
}

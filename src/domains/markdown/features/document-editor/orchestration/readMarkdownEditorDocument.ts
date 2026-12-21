import type { MarkdownDocumentService } from '../../document-storage';
import type { MarkdownEditorDocumentReadResult } from '../definitions/markdownEditorDocument';
import { projectMarkdownEditorPendingRevisions } from '../../pending-revisions';

export async function readMarkdownEditorDocument(params: {
  readonly documentId: string;
  readonly documentStore: MarkdownDocumentService;
}): Promise<MarkdownEditorDocumentReadResult> {
  return {
    ...params.documentStore.getEditorSnapshot(params.documentId),
    pendingRevisions: projectMarkdownEditorPendingRevisions(
      params.documentStore.getPendingRevisions(params.documentId),
    ),
  };
}

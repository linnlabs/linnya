import type { MarkdownRevisionSnapshot } from '@app/schemas';
import { projectMarkdownEditorPendingRevisions } from '../../pending-revisions';
import type { MarkdownDocumentService } from '../../document-storage';
import type { MarkdownEditorDocumentWriteResult } from '../definitions/markdownEditorDocument';

export function writeMarkdownEditorDocument(params: {
  readonly documentId: string;
  readonly content: unknown;
  readonly documentStore: MarkdownDocumentService;
  readonly checkSnapshot?: (snapshot: MarkdownRevisionSnapshot, contentJson: string) => void;
  readonly onChange?: (before: number | undefined, after: number) => void;
}): MarkdownEditorDocumentWriteResult {
  return params.documentStore.runInTransaction(() => {
    const { previous, version, changed, documentContent } = params.documentStore.saveEditorDocument(params.documentId, params.content);
    params.checkSnapshot?.({
      content: documentContent, versionNumber: version.version_number,
      pendingRevisions: projectMarkdownEditorPendingRevisions(params.documentStore.getPendingRevisions(params.documentId)),
    }, version.content_json);
    if (changed) params.onChange?.(previous?.version_number, version.version_number);
    return { versionNumber: version.version_number, changed };
  });
}

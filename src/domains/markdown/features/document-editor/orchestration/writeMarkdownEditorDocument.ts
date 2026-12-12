import type { MarkdownDocumentService } from '../../document-storage';
import type { MarkdownEditorDocumentWriteResult } from '../definitions/markdownEditorDocument';

export function writeMarkdownEditorDocument(params: {
  readonly documentId: string;
  readonly content: unknown;
  readonly documentStore: MarkdownDocumentService;
  readonly onChange?: (before: number | undefined, after: number) => void;
}): MarkdownEditorDocumentWriteResult {
  return params.documentStore.runInTransaction(() => {
    const { previous, version, changed } = params.documentStore.saveEditorDocument(params.documentId, params.content);
    if (changed) params.onChange?.(previous?.version_number, version.version_number);
    return { versionNumber: version.version_number, changed };
  });
}

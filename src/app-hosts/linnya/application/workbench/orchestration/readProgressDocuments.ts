import type { WorkbenchProgress } from '@app/schemas/workbench';
import type { ProgressDocumentPorts } from '../definitions/workbenchPorts';
import { takeLeadingSection } from '../functions/takeLeadingSection';

/** 各项目指定的进展文档。一份读不出来只影响它自己。 */
export function readProgressDocuments(
  ports: ProgressDocumentPorts, fail: (error: unknown) => void,
): Map<string, WorkbenchProgress> {
  const documents = ports.store.list();
  const pending = ports.countPendingRevisions(documents.map(document => document.documentId));
  const readExcerpt = (documentId: string): string | null => {
    try {
      return takeLeadingSection(ports.readText(documentId));
    } catch (error: unknown) {
      fail(error);
      return null;
    }
  };
  return new Map(documents.map(document => [document.projectId, {
    document_node_id: document.documentId,
    title: document.title,
    excerpt_markdown: readExcerpt(document.documentId),
    updated_at: document.updatedAt,
    pending_revision_count: pending.get(document.documentId) ?? 0,
  }]));
}

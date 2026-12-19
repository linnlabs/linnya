import type { WorkbenchProgress } from '@app/schemas/workbench';
import type { ProgressDocumentPorts } from '../definitions/workbenchPorts';
import { takeLeadingSection } from '../functions/takeLeadingSection';

/** 各项目指定的进展文档。一份读不出来只影响它自己。 */
export function readProgressDocuments(
  ports: ProgressDocumentPorts, fail: (error: unknown) => void,
): Map<string, WorkbenchProgress> {
  const documents = ports.store.list();
  let pending: ReadonlyMap<string, number> | null = null;
  try {
    pending = ports.countPendingRevisions(documents.map(document => document.documentId));
  } catch (error: unknown) {
    // 计数读不到只缺“还有几处没确认”，不能因此把文档标题和正文一起丢掉。
    fail(error);
  }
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
    pending_revision_count: pending === null ? null : pending.get(document.documentId) ?? 0,
  }]));
}

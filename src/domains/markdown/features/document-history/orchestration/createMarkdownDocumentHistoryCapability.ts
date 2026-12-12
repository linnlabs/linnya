import type Database from 'better-sqlite3';
import type { DocumentHistoryCapability } from '@linnya/plugin-host-contract/backend/documentHistory';
import { DocumentHistoryError } from 'src/domains/document-history';
import { listMarkdownVersions, type MarkdownDocumentService } from '../../document-storage';

export function createMarkdownDocumentHistoryCapability(
  db: Database.Database,
  store: MarkdownDocumentService,
  publishVersion: (order: number) => void,
): DocumentHistoryCapability {
  return {
    list: ({ documentId }) => listMarkdownVersions(db, documentId),
    async restore({ documentId, versionId, expectedCurrentVersionId }, recordDocumentChange) {
      const current = store.runInTransaction(() => {
        const before = store.getLatestVersion(documentId);
        // 待审修改属于原正文的块。替换正文会使提议错位，甚至被孤块清理一起删除。
        if (before?.id !== expectedCurrentVersionId || before.id === versionId || store.getPendingRevisions(documentId).length) {
          throw new DocumentHistoryError('version_conflict');
        }
        const source = store.getVersionById(documentId, versionId);
        if (!source) throw new DocumentHistoryError('version_not_found');
        const saved = store.restoreDocumentVersion(source);
        recordDocumentChange?.({
          documentId, documentType: 'document', action: 'update', beforeRef: before.id, afterRef: saved.id,
        });
        return {
          versionId: saved.id, order: saved.version_number, createdAt: saved.created_at, isCurrent: true,
          restoredFrom: { versionId: source.id, createdAt: source.created_at },
        };
      });
      publishVersion(current.order);
      return current;
    },
  };
}

import {
  DocumentVersionListSchema, DocumentVersionSummarySchema,
  type DocumentHistoryEntry, type DocumentVersionAuthor, type DocumentVersionSummary,
  type DocumentVersionRestoreRequest, type DocumentHistoryListResponse, type DocumentHistoryRestoreResponse,
} from '@app/schemas/document-history';
import type { BackendPluginDocumentChangeRecorder } from '@linnya/plugin-host-contract/backend/documentChange';
import type { DocumentHistoryCapability } from '@linnya/plugin-host-contract/backend/documentHistory';
import { DocumentHistoryError } from '../definitions/documentHistoryError';
import type { PluginToolContext } from '@linnya/plugin-host-contract/backend/toolRuntime';
import { selectDocumentHistory } from '../functions/selectDocumentHistory';

export function createDocumentHistoryOperations(dependencies: {
  readonly resolve: (documentId: string) => DocumentHistoryCapability;
  readonly context: PluginToolContext;
  readonly reportFailure: (error: unknown) => void;
  /**
   * 这些版本各是谁改的（Host 从行动账本查）。文档类型只知道自己的版本，不知道执行者，
   * 所以由列表这里合上；查不到的版本不在结果里。
   */
  readonly readVersionAuthors: (documentId: string, versionIds: readonly string[]) => ReadonlyMap<string, DocumentVersionAuthor>;
}) {
  function failure(error: unknown, fallback: 'history_unavailable' | 'restore_failed') {
    dependencies.reportFailure(error);
    return { success: false, code: error instanceof DocumentHistoryError ? error.code : fallback } as const;
  }
  async function retained(documentId: string) {
    return DocumentVersionListSchema.parse(await dependencies.resolve(documentId).list({ documentId, context: dependencies.context }));
  }

  async function restore(request: DocumentVersionRestoreRequest, recordDocumentChange?: BackendPluginDocumentChangeRecorder): Promise<DocumentHistoryRestoreResponse> {
    try {
      const current = await dependencies.resolve(request.documentId).restore({ ...request, context: dependencies.context }, recordDocumentChange);
      return { success: true, current: DocumentVersionSummarySchema.parse(current) };
    } catch (error) { return failure(error, 'restore_failed'); }
  }

  return {
    async list(documentId: string): Promise<DocumentHistoryListResponse> {
      try {
        const rows = await retained(documentId);
        const selection = selectDocumentHistory(rows);
        // 只查列表里要显示的版本。
        const authors = dependencies.readVersionAuthors(
          documentId,
          [...selection.recent, ...selection.earlier].map(row => row.versionId),
        );
        const withAuthor = (row: DocumentVersionSummary): DocumentHistoryEntry => {
          const author = authors.get(row.versionId);
          return author === undefined ? row : { ...row, author };
        };
        return { success: true, recent: selection.recent.map(withAuthor), earlier: selection.earlier.map(withAuthor) };
      } catch (error) { return failure(error, 'history_unavailable'); }
    },
    restore,
    async restoreByOrder(
      documentId: string, order: number, recordDocumentChange?: BackendPluginDocumentChangeRecorder,
    ): Promise<DocumentHistoryRestoreResponse> {
      try {
        // 编号有空洞。用同一快照锁定两端身份，交给面板的恢复路径重新检查当前版。
        const rows = await retained(documentId);
        const target = rows.find(row => row.order === order);
        if (!target) return { success: false, code: 'version_not_found' };
        if (target.isCurrent) return { success: false, code: 'version_conflict' };
        return restore({ documentId, versionId: target.versionId, expectedCurrentVersionId: rows[0].versionId }, recordDocumentChange);
      } catch (error) { return failure(error, 'history_unavailable'); }
    },
  };
}

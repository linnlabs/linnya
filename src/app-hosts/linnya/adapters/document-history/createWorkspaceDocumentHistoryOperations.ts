import { DocumentHistoryError } from '@plugin/backend/documentHistory';
import { getDocumentTypeBackendHook } from '@plugin/backend/documentTypeBackendHook';
import { createDocumentHistoryOperations } from 'src/domains/document-history';
import { readDocumentVersionAuthors } from 'src/app-hosts/linnya/application/document-version-authors';
import { WorkspaceService } from 'src/electron-main/services/workspace/workspace';
import { Logger } from 'src/shared/logger';
import type { DatabaseService } from 'src/electron-main/services/database';
import { createMarkdownDocumentHistoryCapability } from 'src/domains/markdown';
import { createWorkspaceMutationPublisher } from 'src/features/workspace/orchestration/workspaceMutationPublisherRegistry';
import { createWorkspaceDocumentUpdatedEvent } from 'src/features/workspace/functions/createWorkspaceDocumentMutationEvent';
import { createMarkdownDocumentStore } from '../../application/markdown-image-assets';

/** CLI 调用在选版和提交时都限制在命令桥绑定的项目；界面沿用当前工作区的文档身份。 */
export function createWorkspaceDocumentHistoryOperations(
  databaseService: Pick<DatabaseService, 'getDb'>,
  projectId?: string,
) {
  const workspaceService = new WorkspaceService(databaseService.getDb());
  const logger = new Logger('DocumentHistory');
  return createDocumentHistoryOperations({
    context: { databaseService, workspaceService },
    resolve(documentId) {
      const node = workspaceService.getNode(documentId);
      if (!node || node.deleted_at !== null || (projectId !== undefined && node.project_id !== projectId)) {
        throw new DocumentHistoryError('document_not_found');
      }
      if (node.type === 'document') {
        const db = databaseService.getDb();
        const publisher = createWorkspaceMutationPublisher();
        return createMarkdownDocumentHistoryCapability(db, createMarkdownDocumentStore(db), versionNumber => {
          publisher.publish(createWorkspaceDocumentUpdatedEvent({
            node, mutationKind: 'version', versionNumber, source: projectId === undefined ? 'user' : 'tool',
          }));
        });
      }
      const capability = getDocumentTypeBackendHook(node.type)?.history;
      if (!capability) throw new DocumentHistoryError('history_unavailable');
      return capability;
    },
    reportFailure: error => logger.error('Document history operation failed', error),
    readVersionAuthors: (documentId, versionIds) =>
      readDocumentVersionAuthors(databaseService.getDb(), documentId, versionIds),
  });
}

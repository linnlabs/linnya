import { getDocumentTypeBackendHook } from '@plugin/backend/documentTypeBackendHook';
import {
  createDocumentCommentOperations,
  createSqliteCommentStore,
  DocumentCommentError,
  type DocumentCommentOperations,
} from 'src/domains/comments';
import type { DatabaseService } from 'src/electron-main/services/database';
import { WorkspaceService } from 'src/electron-main/services/workspace/workspace';
import type { WorkspaceMutationPublisher } from 'src/features/workspace/definitions/workspaceMutationPublisher';
import { createWorkspaceCommentsUpdatedEvent } from 'src/features/workspace/functions/createWorkspaceDocumentMutationEvent';
import { Logger } from 'src/shared/logger';
import { adaptDocumentTypeBackendDatabase } from '../../plugin-registry/documentTypeBackendDatabaseAdapter';

/** 按文档类型接上存放处。命令行调用时限制在绑定的项目内；界面沿用当前工作区的文档身份。 */
export function createWorkspaceDocumentCommentOperations(params: {
  readonly databaseService: Pick<DatabaseService, 'getDb'>;
  readonly publisher: WorkspaceMutationPublisher;
  readonly projectId?: string;
}): DocumentCommentOperations {
  const { databaseService, publisher, projectId } = params;
  const logger = new Logger('DocumentComments');
  return createDocumentCommentOperations({
    resolve(documentId) {
      const db = databaseService.getDb();
      const node = new WorkspaceService(db).getNode(documentId);
      if (!node || node.deleted_at !== null || (projectId !== undefined && node.project_id !== projectId)) {
        throw new DocumentCommentError('document_not_found');
      }
      const capability = getDocumentTypeBackendHook(node.type)?.comments;
      if (!capability) throw new DocumentCommentError('comments_unavailable');
      const readDb = adaptDocumentTypeBackendDatabase(db);
      return createSqliteCommentStore({
        db,
        documentId,
        describeParts: parts => capability.describeParts({ db: readDb, documentId, parts }),
        onChanged: () => publisher.publish(createWorkspaceCommentsUpdatedEvent(node)),
      });
    },
    reportFailure: error => logger.error('Document comment operation failed', error),
  });
}

import { getDocumentTypeBackendHook } from '@plugin/backend/documentTypeBackendHook';
import {
  createDocumentCommentOperations,
  createSqliteCommentStore,
  DocumentCommentError,
  openDocumentCommentTable,
  type DocumentCommentOperations,
} from 'src/domains/comments';
import { createMarkdownCommentStore } from 'src/domains/markdown';
import type { DatabaseService } from 'src/electron-main/services/database';
import { WorkspaceService } from 'src/electron-main/services/workspace/workspace';
import type { WorkspaceMutationPublisher } from 'src/features/workspace/definitions/workspaceMutationPublisher';
import {
  createWorkspaceCommentsUpdatedEvent,
  createWorkspaceDocumentUpdatedEvent,
} from 'src/features/workspace/functions/createWorkspaceDocumentMutationEvent';
import { Logger } from 'src/shared/logger';
import { createMarkdownDocumentStore } from '../../application/markdown-image-assets';
import { checkMarkdownSnapshot } from '../backend-renderer-requests/functions/markdownDocumentPages';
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
      if (node.type === 'document') {
        return createMarkdownCommentStore({
          store: createMarkdownDocumentStore(db),
          documentId,
          table: openDocumentCommentTable(db, documentId),
          checkSnapshot: checkMarkdownSnapshot,
          // 评论与正文同存，跟着正文更新走，编辑器按文档会话的规则接收。只动了评论表时正文没有新版本。
          onChanged: versionNumber => publisher.publish(versionNumber === null
            ? createWorkspaceCommentsUpdatedEvent(node)
            : createWorkspaceDocumentUpdatedEvent({ node, mutationKind: 'incremental', versionNumber })),
        });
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

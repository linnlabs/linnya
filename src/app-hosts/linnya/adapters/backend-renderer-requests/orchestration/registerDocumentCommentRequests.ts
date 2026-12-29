import { DocumentCommentApplyRequestSchema, DocumentCommentListRequestSchema } from '@app/schemas';
import type { DatabaseService } from 'src/electron-main/services/database';
import type { WorkspaceMutationPublisher } from 'src/features/workspace/definitions/workspaceMutationPublisher';
import { createWorkspaceDocumentCommentOperations } from '../../document-comments/createWorkspaceDocumentCommentOperations';
import type { BackendRendererRequestRegistryPort } from '../definitions/backendRendererRequest';

/** 界面请求的执行者一定是用户，请求里没有可以自报身份的字段。 */
export function registerDocumentCommentRequests(
  databaseService: Pick<DatabaseService, 'getDb'>,
  registry: BackendRendererRequestRegistryPort,
  publisher: WorkspaceMutationPublisher,
): void {
  const operations = createWorkspaceDocumentCommentOperations({ databaseService, publisher });
  registry.handle('document-comments:list', request => {
    const { documentId, anchor } = DocumentCommentListRequestSchema.parse(request);
    return operations.list(documentId, anchor);
  });
  registry.handle('document-comments:apply', request => {
    const { documentId, command } = DocumentCommentApplyRequestSchema.parse(request);
    return operations.apply(documentId, command, { kind: 'user' });
  });
}

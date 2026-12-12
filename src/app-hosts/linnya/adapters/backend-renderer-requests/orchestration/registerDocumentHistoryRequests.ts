import { DocumentHistoryListRequestSchema, DocumentVersionRestoreRequestSchema } from '@app/schemas';
import { createWorkspaceDocumentHistoryOperations } from '../../document-history/createWorkspaceDocumentHistoryOperations';
import type { DatabaseService } from 'src/electron-main/services/database';
import type { BackendRendererRequestRegistryPort } from '../definitions/backendRendererRequest';
import { createRendererDocumentChangeRecorder } from './createPluginRendererEvent';

export function registerDocumentHistoryRequests(databaseService: Pick<DatabaseService, 'getDb'>, registry: BackendRendererRequestRegistryPort): void {
  const operations = createWorkspaceDocumentHistoryOperations(databaseService);
  registry.handle('document-history:list', request => operations.list(DocumentHistoryListRequestSchema.parse(request).documentId));
  registry.handle('document-history:restore', request => operations.restore(
    DocumentVersionRestoreRequestSchema.parse(request), createRendererDocumentChangeRecorder(() => databaseService.getDb()),
  ));
}

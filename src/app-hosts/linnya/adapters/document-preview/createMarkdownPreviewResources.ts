import type { PluginSqliteDatabaseLike } from '@linnya/plugin-host-contract/backend/workspaceRuntime';
import type { MarkdownPreviewResources } from 'src/domains/markdown';
import { getDocumentTypeBackendHook } from 'src/plugin-sdk/backend/documentTypeBackendHook';
import { resolveDocumentReference } from 'src/plugin-sdk/backend/documentReferences';
import type { createDocumentPreviewImageResources } from './createDocumentPreviewImageResources';

export function createMarkdownPreviewResources(
  db: PluginSqliteDatabaseLike, images: ReturnType<typeof createDocumentPreviewImageResources>
): MarkdownPreviewResources {
  return {
    ...images,
    readReference(input) {
      const result = resolveDocumentReference(db, input);
      return {
        documentId: result.targetDocumentId,
        title: result.title,
        nodeType: result.nodeType,
        status:
          result.status === 'available' &&
          result.nodeType !== 'document' &&
          !getDocumentTypeBackendHook(result.nodeType ?? '')
            ? 'plugin_unavailable'
            : result.status,
      };
    },
  };
}

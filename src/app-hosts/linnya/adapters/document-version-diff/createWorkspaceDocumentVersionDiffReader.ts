import { RunIdSchema } from '@linnlabs/linnkit/contracts';
import type Database from 'better-sqlite3';
import { createDocumentVersionDiffOperations } from 'src/domains/document-history';
import { createMarkdownVersionDiffCapability } from 'src/domains/markdown';
import { resolveWorkspaceHistoryDocument } from '../document-history/resolveWorkspaceHistoryDocument';
import { getDocumentTypeBackendHook } from 'src/plugin-sdk/backend/documentTypeBackendHook';
import { findFormatOwnershipByNodeType } from '../../plugin-registry/formatOwnershipCatalog';

/**
 * App 组合根：按文档类型路由统一版本历史与只读 Diff（内建 Markdown + 插件 versionDiff hook）。
 * 领域与 Core CLI 只消费此抽象，绝不硬编码具体插件分支。
 */
export function createWorkspaceDocumentVersionDiffReader(db: Database.Database) {
  const markdown = createMarkdownVersionDiffCapability(db);
  const databaseService = Object.freeze({ getDb: () => db });

  return createDocumentVersionDiffOperations({
    resolveDocument: ({ projectId, documentPath }) => resolveWorkspaceHistoryDocument(db, projectId, documentPath),
    resolveProvider: docType => {
      if (docType === 'document') {
        return { status: 'ready', capability: markdown };
      }
      const enabledHook = getDocumentTypeBackendHook(docType);
      if (enabledHook) {
        return enabledHook.versionDiff
          ? { status: 'ready', capability: enabledHook.versionDiff }
          : { status: 'diff_unsupported' };
      }
      const registeredHook = getDocumentTypeBackendHook(docType, { includeDisabled: true });
      const ownership = findFormatOwnershipByNodeType(docType);
      if (registeredHook || (ownership && ownership.pluginId !== 'platform')) {
        return { status: 'plugin_unavailable' };
      }
      return { status: 'diff_unsupported' };
    },
    createContext: ({ projectId, conversationId, agentRunId }) => {
      const parsedRunId = agentRunId ? RunIdSchema.safeParse(agentRunId) : undefined;
      return {
        databaseService,
        workspaceProjectId: projectId,
        ...(conversationId ? { conversationId } : {}),
        ...(parsedRunId?.success ? { runId: parsedRunId.data } : {}),
      };
    },
  });
}

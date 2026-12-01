import { RunIdSchema } from '@linnlabs/linnkit/contracts';
import type Database from 'better-sqlite3';
import { createDocumentVersionDiffOperations } from 'src/domains/document-history';
import { createMarkdownVersionDiffCapability } from 'src/domains/markdown';
import {
  ALLOW_ALL_WORKSPACE_VFS_NODE_TYPES,
  resolveWorkspaceVfsNode,
} from 'src/features/workspace/vfs';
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
    resolveDocument: async ({ projectId, documentPath }) => {
      const resolved = documentPath.startsWith('workspace:/')
        ? await resolveWorkspaceVfsNode({
            db,
            projectId,
            path: documentPath.slice('workspace:'.length),
            nodeTypeAccessPolicy: ALLOW_ALL_WORKSPACE_VFS_NODE_TYPES,
          })
        : documentPath.startsWith('/')
          ? await resolveWorkspaceVfsNode({
              db,
              projectId,
              path: documentPath,
              nodeTypeAccessPolicy: ALLOW_ALL_WORKSPACE_VFS_NODE_TYPES,
            })
          : documentPath.startsWith('workspace:')
            ? await resolveWorkspaceVfsNode({
                db,
                projectId,
                inode: documentPath,
                nodeTypeAccessPolicy: ALLOW_ALL_WORKSPACE_VFS_NODE_TYPES,
              })
            : { ok: false as const };
      if (!resolved.ok) return null;
      const { node } = resolved;
      if (node.type === 'folder' || node.is_virtual || node.source !== 'workspace_node' || !node.project_id) {
        return null;
      }
      return {
        id: node.id,
        projectId: node.project_id,
        docType: node.type,
        documentPath: node.path.startsWith('workspace:') ? node.path : `workspace:${node.path}`,
        deletedAt: node.deleted_at,
      };
    },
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

import {
  useWorkspaceProjectsStore,
  useWorkspaceSelectionStore,
} from '@/domains/workspace/store';
import {
  useWorkspaceTree,
} from '@/domains/workspace/tree';
import type {
  SaveWorkspaceDocumentResult,
  WorkspaceDocumentExportPort,
} from '@/shared/ports/workspaceDocumentExportPort';
import { getWorkspaceNavigationPort } from '@/shared/ports/workspaceNavigationPort';
import { resolveCurrentLayoutMessage } from '../functions/resolveCurrentLayoutMessage';

function getParentIdForNewDocument(): string | null {
  const selectionStore = useWorkspaceSelectionStore();
  const treeStore = useWorkspaceTree();
  const selectedNodeId = selectionStore.lastSelectedNodeId;
  if (!selectedNodeId) return null;

  const selectedNode = treeStore.findNodeById(selectedNodeId);
  if (!selectedNode) return null;

  return selectedNode.type === 'folder' ? selectedNode.id : selectedNode.parentId;
}

export function createWorkspaceDocumentExport(): WorkspaceDocumentExportPort {
  return {
    async saveMarkdownAsDocument(params): Promise<SaveWorkspaceDocumentResult> {
      const projectsStore = useWorkspaceProjectsStore();
      if (!projectsStore.activeProjectId) {
        return {
          success: false,
          error: resolveCurrentLayoutMessage('layout.workspaceDocumentExport.noActiveProject'),
        };
      }

      const treeStore = useWorkspaceTree();
      const parentId = getParentIdForNewDocument();
      // 正文和引用来源随节点一起落库，建好才打开：打开途中用户点了别的文档，也不会留下空文档。
      const { documentId, omittedImageCount } = await treeStore.createDocument({
        name: params.name,
        parentId,
        type: 'document',
        markdown: params.markdown,
        ...(params.citationHydration ? { citationHydration: params.citationHydration } : {}),
        ...(params.imageConversationId ? { imageConversationId: params.imageConversationId } : {}),
        // 对话导出已经生成了明确标题，不应让侧边栏进入重命名态。
        requestRename: false,
        // 这条链路不经过工具投影，需要在创建处显式标记新文档。
        markAsNew: true,
      });

      // 文档此时已经完整存在，打开被后一次点击接管或失败都不改变“已保存”。
      try {
        await getWorkspaceNavigationPort().openDocument({
          documentId,
          type: 'editor',
          projectId: projectsStore.activeProjectId,
          displayName: params.name,
          parentId,
        });
      } catch (error) {
        console.error('[workspaceDocumentExport] 文档已保存，但打开失败:', error);
      }

      return { success: true, documentId, ...(omittedImageCount ? { omittedImageCount } : {}) };
    },
  };
}

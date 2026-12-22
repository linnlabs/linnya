import {
  getActiveFileSession,
  markActiveFileDirty,
  requestSave,
} from '@/domains/workspace/services/file-manager';
import {
  useWorkspaceProjectsStore,
  useWorkspaceSelectionStore,
} from '@/domains/workspace/store';
import {
  useWorkspaceTree,
} from '@/domains/workspace/tree';
import { getMarkdownDocumentEditorRuntimePort } from '@/shared/ports/markdownDocumentEditorRuntimePort';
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
      const documentId = await treeStore.createDocument({
        name: params.name,
        parentId,
        type: 'document',
        // 对话导出已经生成了明确标题，不应让侧边栏进入重命名态。
        requestRename: false,
        // 这条链路不经过工具投影，需要在创建处显式标记新文档。
        markAsNew: true,
      });

      const opened = await getWorkspaceNavigationPort().openDocument({
        documentId,
        type: 'editor',
        projectId: projectsStore.activeProjectId,
        displayName: params.name,
        parentId,
      });

      // 打开被后一次点击接管时，就绪的编辑器属于用户后点的文档，写进去会覆盖它。
      const editor = opened ? getMarkdownDocumentEditorRuntimePort().getReadyEditor() : null;
      if (!editor) {
        return {
          success: false,
          error: resolveCurrentLayoutMessage('layout.workspaceDocumentExport.editorUnavailable'),
          documentId,
        };
      }

      // 直接按源 Markdown 走编辑器正式导入链生成 ProseMirror 文档节点，避免把对话渲染 DOM 中的
      // 代码块语言角标、隐藏复制提示、KaTeX 多重文本和改写后的资源链接文字写进工作区文档。
      let documentNode: ReturnType<typeof editor.schema.nodeFromJSON> | null = null;
      try {
        const { importMarkdownToDocJson } = await import(
          '@/domains/editor/services/markdownConversion'
        );
        const imported = await importMarkdownToDocJson({
          markdown: params.markdown,
          schema: editor.schema,
          citationHydration: params.citationHydration,
          generateCitationId: params.generateCitationId,
        });
        if (imported.docJson) {
          const parsedNode = editor.schema.nodeFromJSON(imported.docJson);
          parsedNode.check();
          documentNode = parsedNode;
        }
      } catch (error) {
        console.error('[workspaceDocumentExport] Markdown 源内容导入失败:', error);
      }

      if (!documentNode) {
        return {
          success: false,
          error: resolveCurrentLayoutMessage('layout.workspaceDocumentExport.markdownImportFailed'),
          documentId,
        };
      }

      // 转换正文期间用户可能已切到别的文档，同一个编辑器里装的是那份文档的正文。
      if (getActiveFileSession()?.documentId !== documentId) {
        return {
          success: false,
          error: resolveCurrentLayoutMessage('layout.workspaceDocumentExport.editorUnavailable'),
          documentId,
        };
      }

      editor.commands.setContent(documentNode);
      markActiveFileDirty(true);

      const saveOk = await requestSave('manual');
      if (!saveOk) {
        return {
          success: true,
          documentId,
          error: resolveCurrentLayoutMessage('layout.workspaceDocumentExport.autoSaveFailed'),
        };
      }

      return {
        success: true,
        documentId,
      };
    },
  };
}

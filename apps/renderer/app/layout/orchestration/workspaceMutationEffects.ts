import type {
  WorkspaceMutationEvent,
  WorkspaceDocumentUpdatedEvent,
  WorkspaceNodeCreatedEvent,
  WorkspaceNodeDeletedEvent,
  WorkspaceNodeMovedEvent,
  WorkspaceNodeRenamedEvent,
  WorkspaceNodeTransferredEvent,
} from '@app/schemas';
import type { WorkspaceMutationEffectsPort } from '@/shared/ports/workspaceMutationEffectsPort';
import { useNavigationScope } from '@/app/navigation';
import { refreshProjectCatalog } from '@/domains/workspace/features/project-catalog';
import { useWorkspaceTree } from '@/domains/workspace/tree';
import { notifyRendererDocumentMutationHandlers } from '@plugin/renderer/documentMutationPort';
import { invalidateMarkdownOpeningRead } from '@/domains/editor/features/document-session/opening';
import { applyPendingRevisionsToOpenMarkdownDocument } from './shared/markdownPendingRevisionRefresh';
import { resolveCurrentOpenDocument } from './resolveCurrentOpenDocument';
import { handleWorkspaceNodeDeletedMutation } from './workspaceNodeDeletion';
import { handleWorkspaceNodeTransferredMutation } from './workspaceNodeTransfer';
import { handleProjectDeleted } from './projectDeletion';

const handledDocumentMutationIds = new Set<string>();
const MAX_HANDLED_DOCUMENT_MUTATION_IDS = 512;

function markDocumentMutationHandled(mutationId: string): boolean {
  if (handledDocumentMutationIds.has(mutationId)) return false;
  handledDocumentMutationIds.add(mutationId);
  if (handledDocumentMutationIds.size > MAX_HANDLED_DOCUMENT_MUTATION_IDS) {
    const oldest = handledDocumentMutationIds.values().next().value;
    if (typeof oldest === 'string') {
      handledDocumentMutationIds.delete(oldest);
    }
  }
  return true;
}

function isCurrentProjectMutation(projectId: string | null): boolean {
  if (!projectId) return false;
  return useNavigationScope().currentProjectId === projectId;
}

async function refreshParentOrRoot(parentId: string | null): Promise<void> {
  const treeStore = useWorkspaceTree();
  if (!parentId) {
    await treeStore.reloadActiveProjectTree();
    return;
  }

  const parentNode = treeStore.findNodeById(parentId);
  if (!parentNode) {
    await treeStore.reloadActiveProjectTree();
    return;
  }

  await treeStore.loadNodeChildren(parentNode);
}

async function handleNodeCreated(event: WorkspaceNodeCreatedEvent): Promise<void> {
  if (!isCurrentProjectMutation(event.projectId)) return;
  const treeStore = useWorkspaceTree();
  treeStore.markNodeAsNew(event.nodeId);
  await refreshParentOrRoot(event.parentId);
}

async function handleNodeRenamed(event: WorkspaceNodeRenamedEvent): Promise<void> {
  if (!isCurrentProjectMutation(event.projectId)) return;
  await refreshParentOrRoot(event.parentId);
}

async function handleNodeMoved(event: WorkspaceNodeMovedEvent): Promise<void> {
  if (!isCurrentProjectMutation(event.projectId)) return;
  await useWorkspaceTree().refreshAfterMove(event.oldParentId, event.parentId);
}

async function handleNodeTransferred(event: WorkspaceNodeTransferredEvent): Promise<void> {
  await handleWorkspaceNodeTransferredMutation(event);
}

async function handleNodeDeleted(event: WorkspaceNodeDeletedEvent): Promise<void> {
  if (!isCurrentProjectMutation(event.projectId)) return;
  await handleWorkspaceNodeDeletedMutation(event);
}

async function handleDocumentUpdated(event: WorkspaceDocumentUpdatedEvent): Promise<void> {
  if (!isCurrentProjectMutation(event.projectId)) return;
  if (!markDocumentMutationHandled(event.mutationId)) return;
  // 新外壳还没绑定 editor 的间隙，当前文档可能为空。
  invalidateMarkdownOpeningRead(event.documentId);

  const currentDocument = resolveCurrentOpenDocument();
  if (!currentDocument) return;
  if (currentDocument.documentId !== event.documentId) return;
  if (currentDocument.nodeType !== event.nodeType) return;

  if (event.nodeType === 'document') {
    await applyPendingRevisionsToOpenMarkdownDocument(event.documentId, event.mutationId);
    return;
  }

  await notifyRendererDocumentMutationHandlers({
    mutationId: event.mutationId,
    projectId: event.projectId,
    documentId: event.documentId,
    nodeType: event.nodeType,
    activeDocumentType: currentDocument.activeDocumentType,
    mutationKind: event.mutationKind,
    ...(event.versionNumber !== undefined ? { versionNumber: event.versionNumber } : {}),
  });
}

export function createWorkspaceMutationEffects(): WorkspaceMutationEffectsPort {
  return {
    async handleWorkspaceMutation(event: WorkspaceMutationEvent) {
      switch (event.type) {
        case 'project.deleted':
          await handleProjectDeleted(event.projectId);
          return;
        case 'project.created':
        case 'project.updated':
          // 项目目录跨当前导航 scope 展示，其他项目的创建或改名也必须被看见。
          await refreshProjectCatalog();
          return;
        case 'workspace.node.created':
          await handleNodeCreated(event);
          return;
        case 'workspace.node.renamed':
          await handleNodeRenamed(event);
          return;
        case 'workspace.node.moved':
          await handleNodeMoved(event);
          return;
        case 'workspace.node.transferred':
          await handleNodeTransferred(event);
          return;
        case 'workspace.node.deleted':
          await handleNodeDeleted(event);
          return;
        case 'workspace.document.updated':
          await handleDocumentUpdated(event);
          return;
        case 'workspace.comments.updated':
          // 内容和文件树都没变，由显示评论的界面自己订阅。
          return;
      }
    },
  };
}

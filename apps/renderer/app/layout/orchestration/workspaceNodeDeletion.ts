import { beginProjectFileNavigation } from './projectFileNavigationIntent';
import { previewDocumentDeletionReferences } from '@plugin/renderer/documentReferences';
import { confirm } from '@/shared/composables/confirmDialog';
import { useWorkspaceLocalization } from '@/domains/workspace/ui/useWorkspaceLocalization';
import { resolveWorkspaceOperationError } from '@/domains/workspace/functions/resolveWorkspaceOperationFailure';
import { workspaceDeletionReferenceConfirmation } from '../functions/workspaceDeletionReferenceConfirmation';
import type { WorkspaceNodeDeletedEvent } from '@app/schemas';
import type {
  WorkspaceNodeDeletionPort,
  WorkspaceNodeDeletionResult,
  WorkspaceNodeDeletionTarget,
} from '@/shared/ports/workspaceNodeDeletionPort';
import { getWorkspaceNavigationPort } from '@/shared/ports/workspaceNavigationPort';
import { useLayoutStore } from '@/app/layout/store/layoutStore';
import { useWorkspaceSelectionStore } from '@/domains/workspace/store/WorkspaceSelectionStore';
import { useWorkspaceTree } from '@/domains/workspace/tree';
import { deactivateIfActiveDocument } from '@/domains/workspace/services/file-manager';
import type { PageSelectionNode } from '@/domains/workspace/features/page-selection-after-removal/definitions/pageSelectionAfterRemoval';
import {
  findRecentProjectPage,
  flattenLoadedWorkspaceTree,
  openWorkspacePage,
  reconcilePageSelectionAfterRemoval,
  refreshRemovedNodeParent,
} from './workspaceNodeRemoval';

const localDeletionRootIds = new Set<string>();
const MAX_LOCAL_DELETION_ROOT_IDS = 512;

function markLocalDeletionRoot(nodeId: string): void {
  localDeletionRootIds.add(nodeId);
  if (localDeletionRootIds.size <= MAX_LOCAL_DELETION_ROOT_IDS) return;
  const oldestNodeId = localDeletionRootIds.values().next().value;
  if (typeof oldestNodeId === 'string') localDeletionRootIds.delete(oldestNodeId);
}

function resolveDeletionProjectId(
  nodesBeforeDeletion: readonly PageSelectionNode[],
  targets: readonly WorkspaceNodeDeletionTarget[],
): string | null {
  for (const target of targets) {
    const node = nodesBeforeDeletion.find((candidate) => candidate.id === target.id);
    if (node) return node.projectId;
  }
  return useLayoutStore().state.activeDocument?.projectId ?? null;
}

function removeNestedDeletionTargets(
  targets: readonly WorkspaceNodeDeletionTarget[],
  nodesBeforeDeletion: readonly PageSelectionNode[],
): WorkspaceNodeDeletionTarget[] {
  const parentByNodeId = new Map(nodesBeforeDeletion.map((node) => [node.id, node.parentId]));
  const targetIds = new Set(targets.map((target) => target.id));
  return targets.filter((target) => {
    let parentId = parentByNodeId.get(target.id) ?? null;
    while (parentId) {
      if (targetIds.has(parentId)) return false;
      parentId = parentByNodeId.get(parentId) ?? null;
    }
    return true;
  });
}

export async function handleWorkspaceNodeDeletedMutation(
  event: WorkspaceNodeDeletedEvent,
): Promise<void> {
  if (localDeletionRootIds.delete(event.nodeId)) return;

  const treeStore = useWorkspaceTree();
  const nodesBeforeDeletion = flattenLoadedWorkspaceTree(treeStore.projectTree);
  const activeDocumentId = useLayoutStore().state.activeDocument?.id ?? null;
  const deletedNodeIds = new Set(event.deletedNodeIds);

  if (activeDocumentId && deletedNodeIds.has(activeDocumentId)) {
    await deactivateIfActiveDocument(activeDocumentId);
  }
  await refreshRemovedNodeParent(event.parentId);
  if (!event.projectId) return;

  await reconcilePageSelectionAfterRemoval({
    nodesBeforeRemoval: nodesBeforeDeletion,
    removedNodeIds: deletedNodeIds,
    activeDocumentId,
    projectId: event.projectId,
  });
}

export function createWorkspaceNodeDeletion(): WorkspaceNodeDeletionPort {
  return {
    async deleteNodes(targets, confirmation): Promise<WorkspaceNodeDeletionResult> {
      const deduplicatedTargets = Array.from(
        new Map(targets.map((target) => [target.id, target])).values(),
      );
      if (deduplicatedTargets.length === 0) {
        return { deletedNodeIds: [], failures: [], cancelled: false };
      }

      const treeStore = useWorkspaceTree();
      const nodesBeforeDeletion = flattenLoadedWorkspaceTree(treeStore.projectTree);
      const uniqueTargets = removeNestedDeletionTargets(deduplicatedTargets, nodesBeforeDeletion);
      const preview = await previewDocumentDeletionReferences({ nodeIds: uniqueTargets.map(target => target.id) });
      const { workspaceMessage } = useWorkspaceLocalization();
      if (confirmation || preview.referenceCount > 0) {
        const accepted = await confirm({
          ...(confirmation ?? { title: workspaceMessage('workspace.sidebar.node.deleteTitle'), message: workspaceMessage('workspace.sidebar.node.batchDeleteMessage', { count: uniqueTargets.length }), confirmText: workspaceMessage('workspace.sidebar.node.deleteConfirm'), cancelText: workspaceMessage('workspace.sidebar.node.deleteCancel') }),
          ...workspaceDeletionReferenceConfirmation(preview, workspaceMessage), isDangerousAction: true,
        });
        if (!accepted) return { deletedNodeIds: [], failures: [], cancelled: true };
      }
      const activeDocumentId = useLayoutStore().state.activeDocument?.id ?? null;
      const projectId = resolveDeletionProjectId(nodesBeforeDeletion, uniqueTargets);
      const deletedNodeIds = new Set<string>();
      const failures: Array<{ nodeId: string; message: string }> = [];

      for (const target of uniqueTargets) {
        if (deletedNodeIds.has(target.id)) continue;
        markLocalDeletionRoot(target.id);
        try {
          const deletedIds = await treeStore.deleteNode(target.id, target.parentId);
          deletedIds.forEach((nodeId) => deletedNodeIds.add(nodeId));
        } catch (error) {
          localDeletionRootIds.delete(target.id);
          failures.push({
            nodeId: target.id,
            message: resolveWorkspaceOperationError(error, workspaceMessage, 'workspace.sidebar.node.deleteFailed'),
          });
        }
      }

      if (deletedNodeIds.size > 0 && projectId) {
        if (activeDocumentId && deletedNodeIds.has(activeDocumentId)) {
          await deactivateIfActiveDocument(activeDocumentId);
        }
        await reconcilePageSelectionAfterRemoval({
          nodesBeforeRemoval: nodesBeforeDeletion,
          removedNodeIds: deletedNodeIds,
          activeDocumentId,
          projectId,
        });
      }

      return {
        cancelled: false,
        deletedNodeIds: Array.from(deletedNodeIds),
        failures,
      };
    },

    async ensureProjectPageSelection(projectId) {
      // 整页上切到文件列表或插件状态变化时只更新侧栏，不能替用户打开文件、离开当前页面。
      if (useLayoutStore().state.scene.kind !== 'workspace') return;
      const navigation = beginProjectFileNavigation();
      if (navigation.ready) {
        await navigation.ready;
        if (!navigation.isCurrent()) return;
      }
      const layoutStore = useLayoutStore();
      const activeDocument = layoutStore.state.activeDocument;
      if (activeDocument?.projectId === projectId) {
        useWorkspaceSelectionStore().selectSingle(activeDocument.id);
        return;
      }

      const candidate = await findRecentProjectPage(projectId, new Set());
      if (!navigation.isCurrent()) return;
      if (candidate) {
        await openWorkspacePage(candidate);
        return;
      }

      useWorkspaceSelectionStore().clearSelection();
      await getWorkspaceNavigationPort().openEmptyProjectFiles(projectId);
    },
  };
}

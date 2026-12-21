import { useNotificationStore } from '@/app/notification';
import { useWorkbenchReturnStore } from '@/app/layout/store/workbenchReturnStore';
import { useWorkspaceDocumentOpen } from '@/app/workflows/workspace-document-open/useWorkspaceDocumentOpen';
import type { WorkbenchTarget } from '@/domains/workbench';
import { useWorkspaceLocalization } from '@/domains/workspace/ui/useWorkspaceLocalization';
import { getWorkspaceNavigationPort } from '@/shared/ports/workspaceNavigationPort';
import { readDocumentReference } from '@plugin/renderer/documentReferences';

/** 总览每一项点开后回到原处，并在标题栏留下“返回总览”。 */
export function useWorkbenchNavigation() {
  const navigation = getWorkspaceNavigationPort();
  const returnStore = useWorkbenchReturnStore();
  const notifications = useNotificationStore();
  const openDocument = useWorkspaceDocumentOpen();
  const { workspaceMessage } = useWorkspaceLocalization();

  async function openTarget(target: WorkbenchTarget): Promise<void> {
    switch (target.kind) {
      case 'conversation':
        await navigation.openConversation({
          conversationId: target.conversationId,
          scope: { kind: 'project', projectId: target.projectId },
          ...(target.decisionCardId ? { decisionCardId: target.decisionCardId } : {}),
        });
        return;
      case 'new-conversation':
        await navigation.openDraftConversation({ kind: 'project', projectId: target.projectId });
        return;
      case 'project':
        await navigation.openProjectOverview(target.projectId);
        return;
      case 'plugins':
        await navigation.openPluginStore();
        return;
      case 'scheduled-task':
        await navigation.openScheduledTasks({ projectId: target.projectId, scheduledTaskId: target.scheduledTaskId });
        return;
      case 'document':
      case 'record':
        await openWorkbenchDocument(target);
    }
  }

  /** 总览只给文档身份；类型、现名在点开时现查，列表显示之后改过名也能打开。 */
  async function openWorkbenchDocument(target: Extract<WorkbenchTarget, { kind: 'document' | 'record' }>): Promise<void> {
    const current = await readDocumentReference({ projectId: target.projectId, documentId: target.documentId });
    if (!current.nodeType) {
      notifications.show(workspaceMessage('workspace.sidebar.node.openFailed', { documentName: target.title }), 'error');
      return;
    }
    await openDocument({
      documentId: target.documentId,
      nodeType: current.nodeType,
      title: current.title ?? target.title,
      ...(target.kind === 'record' ? { parameters: { recordId: target.recordId } } : {}),
    }, target.projectId);
  }

  return async (target: WorkbenchTarget): Promise<void> => {
    returnStore.markDeparture();
    await openTarget(target);
  };
}

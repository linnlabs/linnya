import { useLocalization } from '@/app/localization';
import { useNotificationStore } from '@/app/notification';
import { useEnabledPluginsStore } from '@/app/plugins/enabledPluginsStore';
import { resolveDocumentTypeByNodeType } from '@/app/plugins/registry';
import { getDocumentTypeUnavailableMessage } from '@/app/plugins/functions/documentTypeUnavailablePresentation';
import { resolveDocumentTypeTextPresentation } from '@/app/plugins/functions/pluginContributionPresentation';
import { useWorkspaceLocalization } from '@/domains/workspace/ui/useWorkspaceLocalization';
import {
  getWorkspaceNavigationPort,
  type WorkspaceDocumentNavigationParameters,
  type WorkspaceDocumentNavigationRequest,
} from '@/shared/ports/workspaceNavigationPort';

export interface WorkspaceDocumentOpenTarget {
  readonly documentId: string;
  readonly nodeType: string;
  readonly title: string;
  readonly parentId?: string | null;
  /** 打开后定位到文档里的某处；由文档类型自己解释。 */
  readonly parameters?: WorkspaceDocumentNavigationParameters;
}

/**
 * 整页（项目概览、工作台）上点开一份文档。
 * 数据节点类型不等于编辑器类型；由 app 注册表解析，并沿用文件树的不可用提示。
 */
export function useWorkspaceDocumentOpen() {
  const plugins = useEnabledPluginsStore();
  const notifications = useNotificationStore();
  const navigation = getWorkspaceNavigationPort();
  const { workspaceMessage } = useWorkspaceLocalization();
  const { t } = useLocalization();

  return async (row: WorkspaceDocumentOpenTarget, projectId: string): Promise<void> => {
    const availability = resolveDocumentTypeByNodeType(row.nodeType, plugins.enabledPluginIds, plugins.states);
    if (availability.state !== 'enabled') {
      notifications.show(getDocumentTypeUnavailableMessage(availability, {
        disabled: params => workspaceMessage('workspace.sidebar.node.unavailable.disabled', params),
        missing: params => workspaceMessage('workspace.sidebar.node.unavailable.missing', params),
        loading: params => workspaceMessage('workspace.sidebar.node.unavailable.loading', params),
        loadFailed: params => workspaceMessage('workspace.sidebar.node.unavailable.loadFailed', params),
        unknown: params => workspaceMessage('workspace.sidebar.node.unavailable.unknown', params),
        fallback: () => workspaceMessage('workspace.sidebar.node.unavailable.fallback'),
      }, documentType => resolveDocumentTypeTextPresentation(documentType, t).label), availability.state === 'loading' ? 'info' : 'warning');
      return;
    }

    const revision = notifications.errorRevision;
    try {
      const request: WorkspaceDocumentNavigationRequest = {
        documentId: row.documentId,
        type: availability.documentType.activeDocumentType,
        projectId,
        displayName: row.title,
        parentId: row.parentId,
        parameters: row.parameters,
      };
      // 带定位时走目标跳转：文档已经打开也要重新定位，普通打开会直接沿用现有会话。
      await (row.parameters ? navigation.openDocumentTarget(request) : navigation.openDocument(request));
    } catch (error: unknown) {
      console.error('[workspace-document-open] 打开文档失败:', { documentId: row.documentId, nodeType: row.nodeType, error });
      if (notifications.errorRevision !== revision) return;
      notifications.show(workspaceMessage('workspace.sidebar.node.openFailed', { documentName: row.title }), 'error');
    }
  };
}

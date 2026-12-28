import type { WorkspaceNavigationPort } from '@plugin/renderer/workspaceNavigation';

// 独立页没有项目文档树，将目标留在地址栏，方便开发时核对引用跳转的文档和行。
export function getWorkspaceNavigationPort(): Pick<WorkspaceNavigationPort, 'openDocumentTarget'> {
  return {
    async openDocumentTarget({ documentId, parameters }) {
      const target = new URLSearchParams({ documentId });
      if (typeof parameters?.recordId === 'string') target.set('rowId', parameters.recordId);
      location.hash = target.toString();
      return true;
    },
  };
}

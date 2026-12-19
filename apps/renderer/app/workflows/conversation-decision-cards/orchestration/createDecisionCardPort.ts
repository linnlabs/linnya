import { readDocumentReference } from '@plugin/renderer/documentReferences';
import { useNavigationScope } from '@/app/navigation';
import { decisionCardGateway, type DecisionCardPort } from '@/domains/conversation/features/decision-cards';
import { getWorkspaceNavigationPort } from '@/shared/ports/workspaceNavigationPort';
import DecisionDocumentPreview from '../ui/DecisionDocumentPreview.vue';

/**
 * 决策卡的跨域编排：卡片事实走 App Server；材料里的文档用全应用共用的只读预览显示，
 * 打开走 Workspace 导航。文档按节点身份定位，提卡后改名或移动仍能找到。
 */
export function createDecisionCardPort(): DecisionCardPort {
  return {
    ...decisionCardGateway,
    // 只读预览按当前项目核对范围，别的项目的文档只给“打开”。
    canPreviewDocument: projectId => useNavigationScope().currentProjectId === projectId,
    documentPreview: DecisionDocumentPreview,
    async openDocument({ documentId, projectId, label }) {
      const presentation = await readDocumentReference({ documentId, projectId });
      if (presentation.status !== 'available' || !presentation.nodeType) {
        throw new Error(`Decision document is not openable: ${presentation.status}`);
      }
      await getWorkspaceNavigationPort().openDocumentByNodeType({
        documentId, projectId, nodeType: presentation.nodeType, displayName: presentation.title ?? label,
      });
    },
  };
}

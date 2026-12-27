import { ConversationFileLinkOpenRequestSchema } from '@app/schemas';
import { readDocumentReference } from '@plugin/renderer/documentReferences';
import { decisionCardGateway, type DecisionCardPort } from '@/domains/conversation/features/decision-cards/port';
import { getWorkspaceNavigationPort } from '@/shared/ports/workspaceNavigationPort';

/**
 * 决策卡的跨域编排：卡片事实走 App Server；说明里的文档经 Workspace 导航打开，
 * 真实文件交给系统默认应用。文档按节点身份定位，提卡后改名或移动仍能找到。
 */
export function createDecisionCardPort(): DecisionCardPort {
  return {
    ...decisionCardGateway,
    async openDocument({ documentId, projectId, label }) {
      const presentation = await readDocumentReference({ documentId, projectId });
      if (presentation.status !== 'available' || !presentation.nodeType) {
        throw new Error(`Decision document is not openable: ${presentation.status}`);
      }
      await getWorkspaceNavigationPort().openDocumentByNodeType({
        documentId, projectId, nodeType: presentation.nodeType, displayName: presentation.title ?? label,
      });
    },
    async openFile({ conversationId, locator }) {
      const response = await window.electronAPI.openConversationFileLink(
        ConversationFileLinkOpenRequestSchema.parse({ conversation_id: conversationId, locator }),
      );
      if (!response.success) throw new Error(response.error);
      return response.data;
    },
  };
}

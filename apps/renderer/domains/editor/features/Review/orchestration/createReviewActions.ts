import type { Editor } from '@tiptap/core';
import { streamAgentRun } from '@app/model-inference';
import { useFileStore } from '@/app/active-document';
import { useNotificationStore } from '@/app/notification';
import { generatePrefixedId } from '@/shared/utils/idUtils';
import { workspaceGateway } from '@shared/ipc/workspaceGateway';
import { getWorkspaceContextPort } from '@shared/ports/workspaceContextPort';
import { useUIStore } from '@shared/stores/ui';
import { resolveCurrentEditorMessage } from '../../../functions/resolveCurrentEditorMessage';
import {
  readMarkdownDocumentSessionId,
  refreshMarkdownDocumentSession,
} from '../../document-session';
import {
  createReviewAgent,
  listReviewAgents,
  updateReviewAgent,
} from '../services/reviewAgentsService';
import type { useReviewStore } from '../store/reviewStore';
import type { ReviewAgentDraft } from '../definitions/reviewAgent';
import { projectCustomReviewAgent } from '../functions/reviewAgentState';
import { chunkReviewDocumentFromEditor } from '../utils/reviewDocumentChunker';
import {
  createReviewRunOrchestrator,
  type ReviewEditorLike,
  type ReviewRunOrchestratorDeps,
} from './createReviewRunOrchestrator';

function createDefaultOrchestratorDeps(
  overrides: Partial<ReviewRunOrchestratorDeps> = {},
): ReviewRunOrchestratorDeps {
  return {
    getEditor: () => useUIStore().getEditor() as (Editor & ReviewEditorLike) | null,
    getCurrentDocumentId: () => useFileStore().currentFilePath,
    getEditorDocumentId: readMarkdownDocumentSessionId,
    requestSaveBeforeAiInvoke: () => getWorkspaceContextPort().requestSaveBeforeAiInvoke(),
    readDocument: documentId => workspaceGateway['read-document']({ documentId }),
    refreshDocumentSession: refreshMarkdownDocumentSession,
    chunkDocument: chunkReviewDocumentFromEditor,
    streamAgentRun,
    notifyError: message => useNotificationStore().show(message, 'error'),
    resolveMessage: resolveCurrentEditorMessage,
    generateRunId: () => generatePrefixedId('review-run'),
    ...overrides,
  };
}

export function createReviewActions(
  state: ReturnType<typeof useReviewStore>,
  orchestratorDeps?: Partial<ReviewRunOrchestratorDeps>,
) {
  const reviewRunOrchestrator = createReviewRunOrchestrator(
    state,
    createDefaultOrchestratorDeps(orchestratorDeps),
  );

  async function addCustomAgent(agent: ReviewAgentDraft) {
    const result = await createReviewAgent({
      name: agent.name,
      systemPrompt: agent.systemPrompt ?? '',
      knowledge: agent.knowledge ?? '',
    });

    if (!result.success) {
      console.warn('[reviewStore] 创建自定义角色失败:', result.error);
      return;
    }

    const created = result.data.agent;
    const newAgent = projectCustomReviewAgent(created);
    state.appendCustomAgent(newAgent);

    // 自动选中新创建的角色（如果没满）
    state.selectAgent(newAgent.id);

    // 新建完成后，清理编辑态并返回主界面
    state.exitAgentEditor();
  }

  async function updateCustomAgent(agentId: string, updates: ReviewAgentDraft) {
    const agent = state.availableAgents.find(a => a.id === agentId);
    if (!agent || !agent.isCustom) return;

    const result = await updateReviewAgent({
      id: agentId,
      name: updates.name,
      systemPrompt: updates.systemPrompt,
      knowledge: updates.knowledge,
    });

    if (!result.success) {
      console.warn('[reviewStore] 更新自定义角色失败:', result.error);
      return;
    }

    state.updateCustomAgentFields(agent, projectCustomReviewAgent(result.data.agent));

    // 编辑完成后回到主界面
    state.exitAgentEditor();
  }

  async function loadCustomAgents() {
    const result = await listReviewAgents();
    if (!result.success) {
      console.warn('[reviewStore] 加载自定义角色失败:', result.error);
      return;
    }

    state.replaceCustomAgents((result.data?.agents ?? []).map(projectCustomReviewAgent));
  }

  return {
    addCustomAgent,
    updateCustomAgent,
    loadCustomAgents,
    startReview: reviewRunOrchestrator.startReview,
    cancelReview: reviewRunOrchestrator.cancelReview,
    handleDocumentSwitch: reviewRunOrchestrator.handleDocumentSwitch,
  };
}

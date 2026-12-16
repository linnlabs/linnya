
import { useConversationProjectionActions } from '@/domains/conversation/assistantActions';
import { useToolingFlowOrchestrator } from '@/domains/conversation/assistantActions';
/**
 * @file installBuiltinRendererPluginPorts.ts
 * @description 安装内置渲染端插件 port 的 host 实现。
 *
 * 中文说明：
 * - 这里属于 app-level orchestration：可以协调 conversation、workspace 与插件 SDK；
 * - 插件包不能直接 import conversation store / assistantService，所以由这里承接真实调用；
 * - port 实现保持窄小，避免把 conversation 细节暴露成插件公共 API。
 */

import { nextTick } from 'vue';
import { installApplicationSurfaceHostPorts } from './installApplicationSurfaceHostPorts';
import { useLayoutStore } from '@/app/layout/store/layoutStore';
import { focusRegisteredComposerInput } from '@/domains/conversation/features/composer-focus';
import {
  registerRendererAiInvocationPort,
  type RendererEnsureAiConversationRequest,
  type RendererSendAiMessageRequest,
  type RendererAiHistoryIsolatedRunRequest,
} from '@plugin/renderer/aiInvocationPort';
import { registerRendererComposerCommandPort } from '@plugin/renderer/composerCommandPort';
import { registerRendererConversationSubrunInvocationPort } from '@plugin/renderer/conversationSubrunInvocationPort';
import { registerRendererInteractiveToolPort } from '@plugin/renderer/interactiveTool';
import { registerRendererWindowPastePort } from '@plugin/renderer/windowPaste';
import { registerWorkspaceRuntimePort } from '@plugin/renderer/workspaceRuntime';
import { registerRendererDocumentPreviewPort } from '@plugin/renderer/documentPreview';
import { createDocumentPreviewRendererPort } from '@/app/workflows/document-preview';
import { readDocumentTypeIcon } from '@/app/plugins/documentTypePresentation';
import { registerRendererPluginRuntimePort } from '@plugin/renderer/pluginRuntime';
import { registerRendererPerfObservabilityPort } from '@plugin/renderer/perfObservability';
import { createRendererPerfObservabilityPort } from '@/shared/observability';
import { createRendererPluginRuntimePort } from '../orchestration/createRendererPluginRuntimePort';
import { useNavigationScope } from '@/app/navigation';
import { useFileStore } from '@/app/active-document';
import { useNotificationStore } from '@/app/notification';
import { confirm } from '@/shared/composables/confirmDialog';
import { subscribeToWorkspaceMutation } from '@/shared/ipc/workspaceMutationSubscription';
import { workspaceGateway, type OperationResult } from '@/shared/ipc/workspaceGateway';
import { resolveWorkspaceOperationFailure } from '@/domains/workspace/functions/resolveWorkspaceOperationFailure';
import { resolveCurrentWorkspaceMessage } from '@/domains/workspace/functions/resolveCurrentWorkspaceMessage';
import type { WorkspaceMessageKey } from '@/domains/workspace/definitions/workspaceMessages';
import {
  getActiveFileSession,
  markActiveFileDirty,
} from '@/domains/workspace/services/file-manager';
import { useAssistantStore } from '@/domains/conversation/store/assistantStore';
import { applyConversationAgentChoice } from '@/domains/conversation/features/agent-choice';
import { useChatFlowOrchestrator } from '@/domains/conversation/services/orchestration/chatFlowOrchestrator';
import { listConversationAgentChoices } from '@/app/plugins/registry';
import { useEnabledPluginsStore } from '@/app/plugins/enabledPluginsStore';
import { invokeAssistant } from '@/domains/conversation/services/assistantService';
import { ensureHistoryWindowTailForBottom } from '@/domains/conversation/history';
import { resolveCurrentConversationMessage } from '@/domains/conversation/functions/resolveCurrentConversationMessage';
import { generateMessageId } from '@shared/utils/idUtils';
import { useComposerReferences } from '@/domains/conversation/features/composer-references';
import { registerContributedAssistantRunCancellation } from '@/domains/conversation/ports/contributedAssistantRunCancellationPort';
import { registerToolPresentationProjectionPort } from '@/domains/conversation/ports/toolPresentationProjectionPort';
import { registerToolCompactStepProjectionPort } from '@/domains/conversation/ports/toolCompactStepProjectionPort';
import { createConversationSubrunInvocationPort } from '@/app/workflows/conversation-subruns';
import { createToolCompactStepProjectionPort } from '../orchestration/createToolCompactStepProjectionPort';
import { createToolPresentationProjectionPort } from '../orchestration/createToolPresentationProjectionPort';
import { ensureMaterializedConversation } from '@/domains/conversation/services/orchestration/ensureMaterializedConversation';
import { createConversationUserInputAdmission } from '@/domains/conversation/features/user-input-admission';
import { readHistoricalKnowledgeSnapshot } from '@/domains/conversation/features/citation-presentation/orchestration/readHistoricalKnowledgeSnapshot';
import { registerKnowledgeCitationSearchPort } from '@/domains/editor/ports/knowledgeCitationSearchPort';
import { createKnowledgeCitationSearchPort } from '../orchestration/createKnowledgeCitationSearchPort';
import { createRendererWindowPastePort } from '../orchestration/createRendererWindowPastePort';
import { registerKnowledgeSearchHistoryPort } from '@/domains/conversation/ports/knowledgeSearchHistoryPort';
import { orchestrateCommittedConversationTitle } from '@/domains/conversation/services/orchestration/orchestrateCommittedConversationTitle';

function reportMissingProject(request: RendererAiHistoryIsolatedRunRequest): void {
  reportError(
    request.missingProjectMessage
      ?? resolveCurrentConversationMessage('conversation.flow.pluginRun.missingProject'),
  );
}

async function ensureConversation(request: RendererEnsureAiConversationRequest) {
  const assistantStore = useAssistantStore();
  const navigationScope = useNavigationScope();
  const enabledPluginsStore = useEnabledPluginsStore();
  const agentChoices = listConversationAgentChoices(enabledPluginsStore.enabledPluginIds);
  const agentChoice = request.agentChoiceId
    ? agentChoices.find((choice) => choice.id === request.agentChoiceId) ?? null
    : null;

  if (request.agentChoiceId && !agentChoice) {
    reportError(resolveCurrentConversationMessage('conversation.flow.pluginRun.agentChoiceUnavailable', {
      agentChoiceId: request.agentChoiceId,
    }));
    return null;
  }

  const conversation = await applyConversationAgentChoice({
    assistantStore,
    scopeStore: navigationScope,
    agentChoiceId: agentChoice?.id ?? null,
    choices: agentChoices,
  });

  if (!conversation?.conversationId) {
    return null;
  }

  return { conversationId: conversation.conversationId };
}

async function sendMessage(request: RendererSendAiMessageRequest): Promise<boolean> {
  const chatFlowOrchestrator = useChatFlowOrchestrator();
  return await chatFlowOrchestrator.sendChatMessage({
    text: request.prompt,
    ...(request.userQuote ? { userQuote: request.userQuote } : {}),
  }, {
    conversationId: request.conversationId,
    promptKey: request.promptKey,
    enableTools: request.enableTools,
    fences: request.fences ? [...request.fences] : undefined,
  });
}

function reportError(message: string): void {
  const assistantStore = useAssistantStore();
  assistantStore.setError(message);
}

async function startHistoryIsolatedRun(request: RendererAiHistoryIsolatedRunRequest): Promise<void> {
  const navigationScope = useNavigationScope();
  const assistantStore = useAssistantStore();

  ensureMaterializedConversation(assistantStore, navigationScope);

  const conversation = assistantStore.activeConversation;
  if (!conversation) {
    reportError(resolveCurrentConversationMessage('conversation.flow.pluginRun.noConversation'));
    return;
  }

  const projectId = navigationScope.currentProjectId;
  if (!projectId) {
    reportMissingProject(request);
    return;
  }

  const wasNewConversation = !assistantStore.hasRenderableMessages;
  const runId = generateMessageId();
  const messageId = generateMessageId();
  const activity = { runId, feature: request.activityFeature };
  const userInputAdmission = createConversationUserInputAdmission({
    expectation: { conversationId: conversation.id, messageId, operation: 'append' },
    commitUserInput: useConversationProjectionActions().commitUserInput,
    onCommitted: (_message, event) => {
      orchestrateCommittedConversationTitle({
        event,
        wasNewConversation,
        scope: navigationScope.currentScope,
        onHistorySynced: () => assistantStore.setSelectedConversation(conversation.id),
      });
    },
  });

  const controller = new AbortController();
  assistantStore.startExecution(controller);
  const unregisterCancellation = registerContributedAssistantRunCancellation(
    () => controller.abort(),
  );
  let settled = false;
  const settle = (errorMessage?: string): void => {
    if (settled) return;
    settled = true;
    unregisterCancellation();

    // 旧 run 失去 controller 所有权后，不得清理或改写后来者的执行态。
    if (!assistantStore.clearAbortControllerIfCurrent(controller)) return;
    assistantStore.setLoading(false);
    assistantStore.setStreaming(false);
    if (errorMessage) assistantStore.setError(errorMessage);
  };

  try {
    await ensureHistoryWindowTailForBottom(conversation.id);
    await invokeAssistant(
      {
        userMessage: { text: request.prompt },
        userInputExtension: request.messageExtension,
        projectId,
        options: {
          conversationId: conversation.id,
          messageId,
          promptKey: request.promptKey,
          enableTools: true,
          context: {
            contextBefore: request.contextBefore ?? '',
          },
          historyIsolation: 'isolated',
          projectMetadata: { id: projectId },
          ...(request.documentMetadata
            ? { documentMetadata: request.documentMetadata }
            : {}),
          ...(request.documentFragment
            ? { documentFragment: request.documentFragment }
            : {}),
          activity,
        },
        eventDispatcher: useConversationProjectionActions().handleSseEvent,
      },
      {
        onUserInputCommitted: (event) => {
          userInputAdmission.accept(event);
        },
        onStreamStart: () => {},
        onTransportEnd: () => {
          if (!userInputAdmission.committedMessage) {
            throw new Error('History-isolated run completed without a durable user input commit');
          }
          settle();
        },
        onError: (error) => {
          if (error.name === 'AbortError') {
            settle();
            return;
          }
          console.error('[installBuiltinRendererPluginPorts] History-isolated run stream failed:', error);
          settle(resolveCurrentConversationMessage('conversation.flow.streamFailed'));
        },
      },
      controller.signal
    );
    if (!settled && !controller.signal.aborted && !userInputAdmission.committedMessage) {
      throw new Error('History-isolated run completed without a durable user input commit');
    }
  } catch (err) {
    if (!(err instanceof Error && err.name === 'AbortError')) {
      console.error('[installBuiltinRendererPluginPorts] History-isolated run failed:', err);
      settle(resolveCurrentConversationMessage('conversation.flow.pluginRun.executionFailed'));
    }
  } finally {
    settle();
  }
}

function installWorkspaceRuntimePort(): () => void {
  return registerWorkspaceRuntimePort({
    subscribeMutations: subscribeToWorkspaceMutation,
    getCurrentProjectId: () => useNavigationScope().currentProjectId,
    getActiveFileSession,
    markActiveFileDirty,
    isActiveFileDirty: () => useFileStore().isDirty,
    setActiveFileDirty: (dirty) => useFileStore().setDirty(dirty),
    setActiveFileLoading: (loading) => useFileStore().setLoading(loading),
    setActiveFileSaving: (saving) => useFileStore().setSaving(saving),
    showNotification: (message, type, duration) => useNotificationStore().show(message, type, duration),
    confirm,
    notifyDocumentOpened: (args) => workspaceGateway['notify-document-opened'](args),
    readDocument: (args) => workspaceGateway['read-document'](args),
    saveDocument: (args) => workspaceGateway['save-document'](args),
    createDocument: async (args) =>
      localizeWorkspaceFailure(await workspaceGateway['create-document'](args), 'workspace.sidebar.node.createFileFailed'),
    listFolders: async (args) =>
      localizeWorkspaceFailure(await workspaceGateway['list-folders'](args), 'workspace.sidebar.fileTree.loadFailed'),
    // 与侧边栏删除同一条路径：数据库里打删除标记，界面上没有恢复入口。
    deleteDocument: async ({ documentId }) => {
      const result = await workspaceGateway['delete-node']({ nodeId: documentId });
      return result.success ? { success: true } : localizeWorkspaceFailure(result, 'workspace.sidebar.node.deleteFailed');
    },
  });
}

/**
 * 插件读不到宿主的文案表：失败原样转交，只把面向用户的说明（如重名）按当前语言译好放进 fallback，
 * 插件直接显示它，不必认识宿主的文案键。
 */
function localizeWorkspaceFailure<T>(
  result: OperationResult<T>,
  fallbackKey: WorkspaceMessageKey,
): OperationResult<T> {
  if (result.success) return result;
  const text = resolveWorkspaceOperationFailure(result, resolveCurrentWorkspaceMessage, fallbackKey);
  return { ...result, userMessage: { ...(result.userMessage ?? { key: fallbackKey }), fallback: text } };
}

function installInteractiveToolPort(): () => void {
  return registerRendererInteractiveToolPort({
    concludeInteractiveToolInteraction(options) {
      return useToolingFlowOrchestrator().concludeInteractiveToolInteraction(options);
    },
  });
}

function installWindowPastePort(): () => void {
  return registerRendererWindowPastePort(createRendererWindowPastePort());
}

function installComposerCommandPort(): () => void {
  return registerRendererComposerCommandPort({
    async focusInput() {
      const layout = useLayoutStore();
      if (layout.state.layoutMode === 'editor-centric' && !layout.state.conversationPane.visible) layout.openConversationInRightPane();
      await nextTick();
      return focusRegisteredComposerInput();
    },
    addReference(input) {
      return useComposerReferences().addReference(input);
    },
    removeReference(referenceId) {
      useComposerReferences().removeReference(referenceId);
    },
  });
}

export function installBuiltinRendererPluginPorts(): () => void {
  const disposers: Array<() => void> = [];
  let disposed = false;
  const disposeAll = (): void => {
    if (disposed) return;
    disposed = true;
    while (disposers.length > 0) {
      disposers.pop()?.();
    }
  };
  try {
    disposers.push(registerRendererPluginRuntimePort(createRendererPluginRuntimePort()));
    disposers.push(registerRendererPerfObservabilityPort(createRendererPerfObservabilityPort()));
    disposers.push(installApplicationSurfaceHostPorts());
    disposers.push(registerRendererDocumentPreviewPort({
      ...createDocumentPreviewRendererPort(),
      readTypeIcon: readDocumentTypeIcon,
    }));
    disposers.push(registerToolPresentationProjectionPort(createToolPresentationProjectionPort()));
    disposers.push(registerToolCompactStepProjectionPort(createToolCompactStepProjectionPort()));
    disposers.push(registerKnowledgeSearchHistoryPort({ readCitationSnapshot: readHistoricalKnowledgeSnapshot }));
    disposers.push(registerKnowledgeCitationSearchPort(createKnowledgeCitationSearchPort()));
    disposers.push(installWorkspaceRuntimePort());
    disposers.push(installInteractiveToolPort());
    disposers.push(installComposerCommandPort());
    disposers.push(installWindowPastePort());
    disposers.push(registerRendererConversationSubrunInvocationPort(createConversationSubrunInvocationPort()));
    disposers.push(registerRendererAiInvocationPort({
      id: 'linnya.conversation-ai',
      startHistoryIsolatedRun,
      ensureConversation,
      sendMessage,
      reportError,
    }));
    return disposeAll;
  } catch (error) {
    disposeAll();
    throw error;
  }
}

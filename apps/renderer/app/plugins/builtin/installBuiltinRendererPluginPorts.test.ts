import { useNotificationStore } from '@/app/notification';
import { documentSaveNotificationKey, hideWorkspaceNotification, showWorkspaceNotification } from '@plugin/renderer/workspaceRuntime';
import { createPinia, setActivePinia } from 'pinia';
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { ConversationSelectedAgentIdSchema, PromptKeys } from '@app/schemas';
import { requireRendererAiInvocationPort } from '@plugin/renderer/aiInvocationPort';
import {
  addComposerReference,
  focusComposerInput,
  clearRendererComposerCommandPortForTest,
  removeComposerReference,
} from '@plugin/renderer/composerCommandPort';
import {
  clearRendererConversationSubrunInvocationPortForTest,
  startConversationSubruns,
} from '@plugin/renderer/conversationSubrunInvocationPort';
import type { InvokeAssistantParams } from '@/domains/conversation/services/assistantService';
import type { AssistantServiceCallbacks } from '@/domains/conversation/types';
import { useInteractiveRunStore } from '@/domains/conversation/features/interactive-run';
import {
  activateRendererPlugin,
  clearRendererPluginRegistryForTest,
  registerRendererPlugin,
} from '@/app/plugins/registry';
import { installBuiltinRendererPluginPorts } from './installBuiltinRendererPluginPorts';

vi.mock('@/shared/ipc/workspaceMutationSubscription', () => ({ subscribeToWorkspaceMutation: () => () => {} }));
vi.mock('@/app/layout/store/layoutStore', () => ({ useLayoutStore: () => ({ state: { layoutMode: 'editor-centric', conversationPane: { visible: true } }, openConversationInRightPane: vi.fn() }) }));
vi.mock('@/domains/conversation/features/composer-focus', () => ({ focusRegisteredComposerInput: () => true }));

const sendChatMessageMock = vi.hoisted(() => vi.fn());
const updateSelectedAgentMock = vi.hoisted(() => vi.fn(async (
  _conversationId: string,
  selectedAgentId: unknown,
) => selectedAgentId));
const invokeAssistantMock = vi.hoisted(() => vi.fn<(
  params: InvokeAssistantParams,
  callbacks: AssistantServiceCallbacks,
  signal: AbortSignal,
) => Promise<void>>(async () => undefined));
const resolveCurrentConversationMessageMock = vi.hoisted(() => vi.fn((
  key: string,
  params?: Record<string, unknown>,
) => {
  if (key === 'conversation.flow.pluginRun.agentChoiceUnavailable') {
    return `localized agent choice unavailable: ${params?.agentChoiceId}`;
  }
  if (key === 'conversation.flow.pluginRun.executionFailed') {
    return 'localized execution failed';
  }
  if (key === 'conversation.flow.pluginRun.noConversation') {
    return 'localized no conversation';
  }
  if (key === 'conversation.flow.pluginRun.missingProject') {
    return 'localized missing project';
  }
  return key;
}));
const TestIcon = { name: 'InstallBuiltinRendererPluginPortsTestIcon', template: '<svg />' };
const FIXTURE_PLUGIN_ID = 'renderer-port-fixture';
const FIXTURE_AGENT_ID = ConversationSelectedAgentIdSchema.parse('renderer_port_fixture_agent');
const FIXTURE_PROMPT_KEY = 'renderer_port_fixture_prompt';
const FIXTURE_WORKER_ID = 'fixture-research';
const composerReferenceHarness = vi.hoisted(() => ({
  addReference: vi.fn(() => 'reference-1'),
  removeReference: vi.fn(),
}));
const conversationTitleFeatureHarness = vi.hoisted(() => ({
  registerAutomaticCandidate: vi.fn(),
  handleUserMessage: vi.fn(async () => undefined),
  discardConversation: vi.fn(),
}));

const assistantHarness = vi.hoisted(() => {
  type TestConversation = {
    id: string;
    title: string;
    createdAt: number;
    updatedAt: number;
    messages: Array<Record<string, unknown>>;
    metadata: Record<string, unknown>;
    selectedAgentId: unknown;
  };

  const state = {
    activeConversation: null as TestConversation | null,
    activeConversationId: null as string | null,
  };

  const store = {
    get activeConversation() {
      return state.activeConversation;
    },
    get activeConversationId() {
      return state.activeConversationId;
    },
    get activeMessages() {
      return state.activeConversation?.messages ?? [];
    },
    get isBusy() {
      return false;
    },
    createNewConversation: vi.fn(() => {
      const conversation: TestConversation = {
        id: 'conversation-1',
        title: 'Plugin edit',
        createdAt: 1,
        updatedAt: 1,
        messages: [],
        metadata: {},
        selectedAgentId: null,
      };
      state.activeConversation = conversation;
      state.activeConversationId = conversation.id;
      return conversation.id;
    }),
    setConversationSelectedAgent: vi.fn((conversationId: string, selectedAgentId: unknown) => {
      if (state.activeConversation?.id !== conversationId) return;
      state.activeConversation.selectedAgentId = selectedAgentId;
    }),
    setError: vi.fn(),
    commitUserInput: vi.fn((event: {
      id: string;
      conversation_id: string;
      content: string;
      timestamp: number;
    }) => {
      const message = {
        id: event.id,
        role: 'user' as const,
        type: 'user_input' as const,
        content: event.content,
        timestamp: event.timestamp,
      };
      if (state.activeConversation?.id === event.conversation_id) {
        state.activeConversation.messages.push(message);
      }
      return message;
    }),
    appendMessage: vi.fn(),
    setSelectedConversation: vi.fn(),
  };

  return { state, store };
});

const scopeHarness = vi.hoisted(() => ({
  store: {
    currentScope: { kind: 'linnya-assistant' as const },
    currentProjectId: 'project-1' as string | null,
    materializeCurrentDraft: vi.fn(),
  },
}));

vi.mock('@/domains/conversation/assistantActions', () => ({
  useToolingFlowOrchestrator: () => assistantHarness.store,
  useConversationProjectionActions: () => assistantHarness.store,
}));

vi.mock('@/domains/conversation/store/assistantStore', () => ({
  useAssistantStore: () => assistantHarness.store,
}));

vi.mock('@/domains/conversation/features/conversation-title', () => ({
  useConversationTitleFeature: () => conversationTitleFeatureHarness,
}));

vi.mock('@/domains/conversation/history/services/historyApiService', () => ({
  historyApiService: {
    updateSelectedAgent: updateSelectedAgentMock,
  },
}));

vi.mock('@/app/navigation', () => ({
  useNavigationScope: () => scopeHarness.store,
}));

vi.mock('@/domains/conversation/services/orchestration/chatFlowOrchestrator', () => ({
  useChatFlowOrchestrator: () => ({
    sendChatMessage: sendChatMessageMock,
  }),
}));

vi.mock('@/app/plugins/enabledPluginsStore', () => ({
  useEnabledPluginsStore: () => ({
    enabledPluginIds: new Set(['renderer-port-fixture']),
  }),
}));

vi.mock('@/app/active-document', () => ({
  useFileStore: () => ({
    isDirty: false,
    setDirty: vi.fn(),
    setLoading: vi.fn(),
    setSaving: vi.fn(),
  }),
}));

vi.mock('@/shared/ipc/workspaceGateway', () => ({
  workspaceGateway: {
    'notify-document-opened': vi.fn(async () => ({ success: true })),
    'create-document': vi.fn(async () => ({
      success: true,
      data: { documentId: 'document-1' },
    })),
  },
}));

vi.mock('@/domains/workspace/services/file-manager', () => ({
  getActiveFileSession: vi.fn(() => null),
  markActiveFileDirty: vi.fn(),
}));

vi.mock('@/domains/conversation/services/assistantService', () => ({
  invokeAssistant: invokeAssistantMock,
}));

vi.mock('@/domains/conversation/history', () => ({
  ensureHistoryWindowTailForBottom: vi.fn(async () => undefined),
}));

vi.mock('@/domains/conversation/services/orchestration/helpers/requestSaveBeforeAssistantInvoke', () => ({
  requestSaveBeforeAssistantInvoke: vi.fn(async () => undefined),
}));

vi.mock('@/domains/conversation/functions/resolveCurrentConversationMessage', () => ({
  resolveCurrentConversationMessage: resolveCurrentConversationMessageMock,
}));

vi.mock('@/domains/conversation/features/composer-references', () => ({
  useComposerReferences: () => composerReferenceHarness,
}));

vi.mock('@/domains/conversation/features/composer-drafts', () => ({
  assignComposerDraftToConversation: vi.fn(),
}));

vi.mock('@/domains/conversation/history/orchestration/scheduleSyncConversationToHistory', () => ({
  scheduleSyncConversationToHistory: vi.fn(),
}));

vi.mock('@shared/utils/idUtils', () => ({
  generateMessageId: vi.fn(() => 'message-1'),
}));

describe('installBuiltinRendererPluginPorts AI invocation port', () => {
  let disposeBuiltinPorts: (() => void) | null = null;

  afterEach(() => {
    disposeBuiltinPorts?.();
    disposeBuiltinPorts = null;
  });

  beforeEach(async () => {
    setActivePinia(createPinia());
    clearRendererComposerCommandPortForTest();
    clearRendererConversationSubrunInvocationPortForTest();
    clearRendererPluginRegistryForTest();
    registerRendererPlugin({
      meta: {
        id: FIXTURE_PLUGIN_ID,
        name: 'Renderer Port Fixture',
        version: '1.0.0',
        description: 'Renderer port contract fixture',
        developer: 'Linnya',
        builtin: true,
        required: false,
      },
      conversationAgentChoices: [{
        id: 'fixture-agent-choice',
        agentId: FIXTURE_AGENT_ID,
        menuText: '测试 Agent',
        pillText: '测试',
        ariaLabel: '已开启：测试 Agent',
        iconComponent: TestIcon,
      }],
      subrunWorkers: [{ id: FIXTURE_WORKER_ID, promptKey: FIXTURE_PROMPT_KEY }],
    });
    await activateRendererPlugin(FIXTURE_PLUGIN_ID);
    vi.clearAllMocks();
    assistantHarness.state.activeConversation = null;
    assistantHarness.state.activeConversationId = null;
    scopeHarness.store.currentProjectId = 'project-1';
    invokeAssistantMock.mockImplementation(async (params, callbacks) => {
      const conversationId = params.options?.conversationId;
      const messageId = params.options?.messageId;
      if (conversationId && messageId) {
        await callbacks.onUserInputCommitted?.({
          type: 'user_input_committed',
          id: messageId,
          timestamp: 2,
          conversation_id: conversationId,
          turn_id: 'turn-1',
          operation: 'append',
          content: params.userMessage.text,
          raw_content: params.userMessage.text,
        });
        await callbacks.onTransportOutcome?.({
          kind: 'ended',
          event: {
            type: 'transport_end',
            id: 'transport-end-1',
            timestamp: 3,
            conversation_id: conversationId,
            turn_id: 'turn-1',
            execution_id: 'execution-1',
            reason: 'complete',
          },
        });
      }
    });
    disposeBuiltinPorts = installBuiltinRendererPluginPorts();
  });

  it('插件和宿主的同一通知在全局区合并，保留操作与未保存标记', () => {
    const store = useNotificationStore();
    const action = { label: '重试', onClick: vi.fn() };
    store.show('导出完成', 'success');
    store.show('未保存', 'error', { action });
    showWorkspaceNotification('未保存', 'error', { action, persistent: true });
    expect(store.visible).toMatchObject([
      { message: '导出完成' },
      { message: '未保存', type: 'error', action, persistent: true },
    ]);
  });

  it('插件和宿主可互相撤回同一文档的保存失败，其他文档不受影响', () => {
    const store = useNotificationStore();
    const first = documentSaveNotificationKey('first');
    const second = documentSaveNotificationKey('second');
    showWorkspaceNotification('未保存', 'error', { recoveryKey: first });
    store.show('未保存', 'error', { recoveryKey: second });
    store.hide(first);
    expect(store.visible).toMatchObject([{ recoveryKey: second, persistent: true }]);
    hideWorkspaceNotification(second);
    expect(store.visible).toEqual([]);
  });

  it('releases composer and subrun ports via disposer so reinstallation succeeds without duplicate errors', () => {
    expect(() => installBuiltinRendererPluginPorts()).toThrow(/重复注册/);

    disposeBuiltinPorts?.();
    disposeBuiltinPorts = null;

    expect(() => addComposerReference({
      text: 'After dispose',
      pluginId: 'fixture-plugin',
      kind: 'node',
    })).toThrow(/尚未注册/);

    disposeBuiltinPorts = installBuiltinRendererPluginPorts();
    expect(addComposerReference({
      text: 'After reinstall',
      pluginId: 'fixture-plugin',
      kind: 'node',
    })).toBe('reference-1');
  });

  it('binds composer reference commands without exposing the conversation feature', () => {
    const input = {
      text: 'Node A',
      pluginId: 'fixture-plugin',
      kind: 'node',
    };

    expect(addComposerReference(input)).toBe('reference-1');
    removeComposerReference('reference-1');

    expect(composerReferenceHarness.addReference).toHaveBeenCalledWith(input);
    expect(composerReferenceHarness.removeReference).toHaveBeenCalledWith('reference-1');
  });

  it('聚焦命令只返回当前输入框可聚焦结果', async () => { expect(await focusComposerInput()).toBe(true); });

  it('starts a visible subrun run through a declared worker', async () => {
    const handle = startConversationSubruns({
      pluginId: FIXTURE_PLUGIN_ID,
      workerId: FIXTURE_WORKER_ID,
      prompt: '研究当前页面',
      activityFeature: 'fixture_research',
      subruns: [{ description: '当前页面', prompt: '研究当前页面内容' }],
    });

    expect(handle.runId).toBe('message-1');
    await handle.completion;
    expect(assistantHarness.store.commitUserInput).toHaveBeenCalledOnce();
    expect(invokeAssistantMock).toHaveBeenCalledWith(
      expect.objectContaining({
        options: expect.objectContaining({
          promptKey: PromptKeys.SYSTEM_BATCH_SUMMARIZER,
          hostToolCall: {
            tool_name: 'subrun_batch',
            args: {
              worker_prompt_key: FIXTURE_PROMPT_KEY,
              subruns: [{
                unit_id: 'subrun-unit-message-1',
                subrun_id: 'subrun-message-1',
                description: '当前页面',
                prompt: '研究当前页面内容',
              }],
            },
          },
        }),
      }),
      expect.any(Object),
      expect.any(AbortSignal),
    );
  });

  it('通过贡献的 Agent choice 正式化并持久化会话', async () => {
    const port = requireRendererAiInvocationPort();

    const conversation = await port.ensureConversation({
      agentChoiceId: 'fixture-agent-choice',
    });

    expect(conversation).toEqual({ conversationId: 'conversation-1' });
    expect(assistantHarness.store.createNewConversation).toHaveBeenCalledWith(null);
    expect(scopeHarness.store.materializeCurrentDraft).toHaveBeenCalledWith('conversation-1');
    expect(updateSelectedAgentMock).toHaveBeenCalledWith(
      'conversation-1',
      FIXTURE_AGENT_ID,
      null,
    );
    expect(assistantHarness.state.activeConversation?.selectedAgentId).toBe(FIXTURE_AGENT_ID);
  });

  it('sends messages through chat flow with fences and user quote preserved', async () => {
    sendChatMessageMock.mockResolvedValueOnce(true);
    const port = requireRendererAiInvocationPort();

    const result = await port.sendMessage({
      conversationId: 'conversation-1',
      prompt: '改成圆角矩形',
      promptKey: FIXTURE_PROMPT_KEY,
      enableTools: true,
      fences: [{ kind: 'fixture-selection', content: 'source' }],
      userQuote: {
        items: [{
          id: 'reference-11111111111111111111111111111111',
          pluginId: FIXTURE_PLUGIN_ID,
          kind: 'fixture-source-selection',
          text: '第 1 页元素',
          label: '第 1 页',
        }],
      },
    });

    expect(result).toBe(true);
    expect(sendChatMessageMock).toHaveBeenCalledWith({
      text: '改成圆角矩形',
      userQuote: {
        items: [{
          id: 'reference-11111111111111111111111111111111',
          pluginId: FIXTURE_PLUGIN_ID,
          kind: 'fixture-source-selection',
          text: '第 1 页元素',
          label: '第 1 页',
        }],
      },
    }, {
      conversationId: 'conversation-1',
      promptKey: FIXTURE_PROMPT_KEY,
      enableTools: true,
      fences: [{ kind: 'fixture-selection', content: 'source' }],
    });
  });

  it('reports an error when a requested agent choice is not registered or enabled', async () => {
    const port = requireRendererAiInvocationPort();

    const conversation = await port.ensureConversation({
      agentChoiceId: 'missing-agent-choice',
    });

    expect(conversation).toBeNull();
    expect(resolveCurrentConversationMessageMock).toHaveBeenCalledWith(
      'conversation.flow.pluginRun.agentChoiceUnavailable',
      { agentChoiceId: 'missing-agent-choice' },
    );
    expect(assistantHarness.store.setError).toHaveBeenCalledWith(
      'localized agent choice unavailable: missing-agent-choice',
    );
  });

  it('reports history-isolated run failures through the AI invocation error port', async () => {
    invokeAssistantMock.mockImplementationOnce(async (_params, callbacks) => {
      await callbacks.onError?.(new Error('boom'));
    });
    const port = requireRendererAiInvocationPort();

    await port.startHistoryIsolatedRun({
      prompt: '生成一个文档',
      promptKey: FIXTURE_PROMPT_KEY,
      activityFeature: 'fixture-test',
    });
    const invocationOptions = invokeAssistantMock.mock.calls[0]?.[0]?.options;
    expect(invocationOptions?.historyIsolation).toBe('isolated');
    expect(invocationOptions?.conversationHistory).toBeUndefined();
    expect(invocationOptions?.activity).toMatchObject({ feature: 'fixture-test' });
    expect(invocationOptions?.activity?.runId).toEqual(expect.any(String));

    expect(assistantHarness.store.setError).toHaveBeenCalledWith('localized execution failed');
    // 没走到连接收尾的失败也要结束启动态，否则这个对话会一直被当作忙碌。
    expect(useInteractiveRunStore().snapshotFor('conversation-1')?.status).toBe('failed');
  });
});

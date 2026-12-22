// @vitest-environment jsdom
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ScriptedLlmTurn } from '@linnlabs/linnkit/testkit';
import { useAnnotationRunOrchestrator } from '@/domains/conversation/services/orchestration/annotationRunOrchestrator';
import { cancelAssistantActivity } from '@/domains/conversation/services/orchestration/cancelAssistantActivity';
import { useAnnotationRunExecutionStore } from '@/domains/conversation/features/annotation-run/store/annotationRunExecutionStore';
import { useInteractiveRunStore } from '@/domains/conversation/features/interactive-run/store/interactiveRunStore';
import { useAssistantStore } from '@/domains/conversation/store/assistantStore';
import { useConversationState } from '@/domains/conversation/store/conversationState';
import { resetAgentRuntimeSingletonsForTest } from 'src/electron-main/services/agentRuntimeSingletons';
import {
  clearPluginRuntimeStateForTests,
  setPluginRuntimeStateForTests,
} from '../../../plugin-registry/pluginRuntimeState';
import { installRecoveryModelFixture } from '../__test-helpers__/createDurableFlowHarness';
import { heldTurn, startConversationHttpHost } from '../__test-helpers__/conversationHttpHost';

let host: Awaited<ReturnType<typeof startConversationHttpHost>>;

vi.mock('@/shared/services/aiService/common', () => ({
  getApiBaseUrl: async () => host.baseUrl,
  apiFetch: (...args: Parameters<typeof fetch>) => fetch(...args),
}));
vi.mock('@/app/navigation', () => ({
  useNavigationScope: () => ({
    currentScope: { kind: 'project', projectId: 'project-1' },
    currentProjectId: 'project-1',
    rememberLastActiveConversation: vi.fn(),
    materializeCurrentDraft: vi.fn(),
  }),
}));
vi.mock('@/domains/conversation/services/orchestration/helpers', () => ({
  useWorkspaceMetadata: () => ({
    buildWorkspaceMetadata: () => ({ projectId: 'project-1', projectMetadata: { id: 'project-1' } }),
  }),
}));
vi.mock('@/domains/conversation/services/orchestration/helpers/requestSaveBeforeAssistantInvoke', () => ({
  requestSaveBeforeAssistantInvoke: async () => undefined,
}));
vi.mock('@app/model-inference', () => ({ determineModelId: () => 'scripted-test-model' }));
vi.mock('@/domains/conversation/services/orchestration/orchestrateCommittedConversationTitle', () => ({
  orchestrateCommittedConversationTitle: vi.fn(),
}));

const heldAnswer = (answer: string) => heldTurn({ contentChunks: [answer] });

/** 编辑器一侧的替身：只记录批注写回的文字。 */
function annotationEditor() {
  const written: string[] = [];
  const errors: string[] = [];
  return {
    written,
    errors,
    handlers: {
      onStreamChunk: (text: string) => { written.push(text); },
      onTransportEnd: () => undefined,
      onError: (message: string) => { errors.push(message); },
    },
  };
}

async function startHost(script: readonly ScriptedLlmTurn[]): Promise<void> {
  host = await startConversationHttpHost(script);
}

function openConversation(id: string): void {
  const state = useConversationState();
  if (!state.conversations.some(conversation => conversation.id === id)) {
    state.conversations.push({
      id, title: id, titleOrigin: 'explicit', messages: [], createdAt: 1, updatedAt: 1, selectedAgentId: null,
    });
  }
  state.activeConversationId = id;
}

function askAi(prompt: string, editor: ReturnType<typeof annotationEditor>): Promise<void> {
  return useAnnotationRunOrchestrator().executeAnnotationRun({
    prompt, options: { promptKey: 'annotation' }, streamHandlers: editor.handlers,
  });
}

beforeEach(() => {
  setPluginRuntimeStateForTests({ installedPluginIds: ['platform'], enabledPluginIds: ['platform'] });
  installRecoveryModelFixture();
  setActivePinia(createPinia());
});

afterEach(async () => {
  await host.close();
  resetAgentRuntimeSingletonsForTest();
  clearPluginRuntimeStateForTests();
  vi.restoreAllMocks();
});

describe('编辑器批注的前后两次 AI 运行（真实 HTTP、Flow 与 SQLite，只替换上游模型）', () => {
  it('换新一次时先让后台停下旧的，旧结果不进批注也不进对话，新的一次正常写完', async () => {
    const old = heldAnswer('旧的回答');
    await startHost([old.turn, { contentChunks: ['新的回答'] }]);
    openConversation('conversation-a');
    const first = annotationEditor();
    const second = annotationEditor();

    const oldRun = askAi('旧的问题', first);
    await old.entered;
    const newRun = askAi('新的问题', second);
    await newRun;
    old.release();
    await oldRun;

    expect(old.isAborted()).toBe(true);
    expect(await host.rootRuns('conversation-a')).toEqual(['cancelled', 'completed']);
    expect(await host.savedAnswers('conversation-a')).toEqual(['新的回答']);
    expect(first.written).toEqual([]);
    expect(second.written.join('')).toBe('新的回答');
    expect(second.errors).toEqual([]);
    expect(useAssistantStore().isLoading).toBe(false);
  });

  it('旧批注属于另一个对话时同样先停下它，两个对话各自只留自己的结果', async () => {
    const old = heldAnswer('旧的回答');
    await startHost([old.turn, { contentChunks: ['新的回答'] }]);
    openConversation('conversation-a');
    const first = annotationEditor();
    const oldRun = askAi('旧的问题', first);
    await old.entered;

    openConversation('conversation-b');
    const second = annotationEditor();
    await askAi('新的问题', second);
    old.release();
    await oldRun;

    expect(await host.rootRuns('conversation-a')).toEqual(['cancelled']);
    expect(await host.savedAnswers('conversation-a')).toEqual([]);
    expect(await host.rootRuns('conversation-b')).toEqual(['completed']);
    expect(first.written).toEqual([]);
    expect(second.written.join('')).toBe('新的回答');
  });

  it('发出后还没拿到运行编号就点停止，随即换新一次：旧的在后台停下，新的一次不被拒绝', async () => {
    const old = heldAnswer('旧的回答');
    await startHost([old.turn, { contentChunks: ['新的回答'] }]);
    openConversation('conversation-a');
    const first = annotationEditor();
    const oldRun = askAi('旧的问题', first);
    await vi.waitFor(() => {
      expect(useInteractiveRunStore().snapshotFor('conversation-a')).toMatchObject({ status: 'starting' });
    }, { interval: 0 });
    expect(useInteractiveRunStore().snapshotFor('conversation-a')?.runId).toBeUndefined();

    cancelAssistantActivity();
    const second = annotationEditor();
    await askAi('新的问题', second);
    old.release();
    await oldRun;

    expect(await host.rootRuns('conversation-a')).toEqual(['cancelled', 'completed']);
    expect(await host.savedAnswers('conversation-a')).toEqual(['新的回答']);
    expect(first.written).toEqual([]);
    expect(second.written.join('')).toBe('新的回答');
    expect(second.errors).toEqual([]);
  });

  it('等旧的一次收口期间再触发一次，只有最后一次会请求模型', async () => {
    const old = heldAnswer('旧的回答');
    await startHost([old.turn, { contentChunks: ['最后的回答'] }]);
    openConversation('conversation-a');
    const editors = [annotationEditor(), annotationEditor(), annotationEditor()] as const;
    const runs = [askAi('第一次', editors[0])];
    await old.entered;
    runs.push(askAi('第二次', editors[1]), askAi('第三次', editors[2]));
    await Promise.all(runs);

    expect(await host.rootRuns('conversation-a')).toEqual(['cancelled', 'completed']);
    expect(editors.map(editor => editor.written.join(''))).toEqual(['', '', '最后的回答']);
    expect(editors.flatMap(editor => editor.errors)).toEqual([]);
  });

  it('后台取消失败时不开始新的一次，旧的一次按原身份继续占用对话且不再写进批注，再试即可换掉', async () => {
    const old = heldAnswer('旧的回答');
    await startHost([old.turn, { contentChunks: ['新的回答'] }]);
    openConversation('conversation-a');
    const first = annotationEditor();
    const oldRun = askAi('旧的问题', first);
    await old.entered;

    host.failCancellation(true);
    const rejected = annotationEditor();
    await askAi('新的问题', rejected);
    expect(rejected.errors).toHaveLength(1);
    expect(await host.rootRuns('conversation-a')).toEqual(['running']);
    expect(useInteractiveRunStore().snapshotFor('conversation-a')).toMatchObject({ status: 'running' });

    host.failCancellation(false);
    const retried = annotationEditor();
    await askAi('新的问题', retried);
    old.release();
    await oldRun;
    expect(await host.rootRuns('conversation-a')).toEqual(['cancelled', 'completed']);
    expect(first.written).toEqual([]);
    expect(retried.written.join('')).toBe('新的回答');
  });

  it('对话里正在进行的是正文回复时，批注不会把它当成旧批注取消', async () => {
    const chat = heldAnswer('正文回复');
    await startHost([chat.turn]);
    openConversation('conversation-a');
    const interactiveRuns = useInteractiveRunStore();
    const chatController = new AbortController();
    interactiveRuns.beginStart('conversation-a', chatController);
    const chatting = host.fixture.flow.next({
      conversation_id: 'conversation-a',
      new_events: [{ type: 'user_input', content: '正文问题', source: 'user', timestamp: 1 }],
      options: { promptKey: 'default', model_id: 'scripted-test-model' },
    }, event => { if (event.type !== 'user_input_committed') interactiveRuns.observeEvent(event); });
    await chat.entered;

    const annotation = annotationEditor();
    await askAi('批注问题', annotation);
    expect(annotation.errors).toHaveLength(1);
    chat.release();
    await chatting;

    expect(await host.rootRuns('conversation-a')).toEqual(['completed']);
    expect(await host.savedAnswers('conversation-a')).toEqual(['正文回复']);
  });

  it('对话被删除后本地连接断开，批注占用释放，旧结果不再写进批注', async () => {
    const old = heldAnswer('旧的回答');
    await startHost([old.turn]);
    openConversation('conversation-a');
    const first = annotationEditor();
    const oldRun = askAi('旧的问题', first);
    await old.entered;

    // 与正式删除同序：Host 先停下该对话的全部运行，前端再丢弃本地状态。
    const { run } = await host.fixture.flow.getActiveForegroundRun('conversation-a');
    if (!run) throw new Error('Expected admitted annotation run');
    await host.fixture.flow.cancelRun(run.run_id, 'conversation-a', 'conversation deleted');
    useInteractiveRunStore().forgetConversation('conversation-a');
    await oldRun;

    expect(old.isAborted()).toBe(true);
    expect(first.written).toEqual([]);
    expect(useAnnotationRunExecutionStore()).toMatchObject({
      isStreaming: false, currentAbortController: null, foregroundTransport: null,
    });
  });
});

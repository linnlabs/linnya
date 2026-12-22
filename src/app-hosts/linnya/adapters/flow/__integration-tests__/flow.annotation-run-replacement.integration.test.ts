// @vitest-environment jsdom
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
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
import { createDurableFlowHarness, installRecoveryModelFixture } from '../__test-helpers__/createDurableFlowHarness';
import { createConversationFlowRouter } from '../flow.router';

let baseUrl: string;

vi.mock('@/shared/services/aiService/common', () => ({
  getApiBaseUrl: async () => baseUrl,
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

/** 模型停在首个输出之前；放行后仍会继续产出，用来暴露“旧的一次没有真正停下”。 */
function heldAnswer(answer: string) {
  let release!: () => void;
  const released = new Promise<void>(resolve => { release = resolve; });
  let enter!: () => void;
  const entered = new Promise<void>(resolve => { enter = resolve; });
  let signal: AbortSignal | undefined;
  const turn: ScriptedLlmTurn = {
    contentChunks: [answer],
    assertCall: async ({ request }) => {
      signal = request.signal;
      enter();
      await Promise.race([
        released,
        new Promise<void>(resolve => signal?.addEventListener('abort', () => resolve(), { once: true })),
      ]);
    },
  };
  return { turn, entered, release: () => release(), isAborted: () => signal?.aborted === true };
}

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

let directory: string;
let fixture: Awaited<ReturnType<typeof createDurableFlowHarness>>;
let server: Server;
/** 让取消命令在 HTTP 层失败，模拟后台暂时不可达。 */
let failCancellation: boolean;

async function startHost(script: readonly ScriptedLlmTurn[]): Promise<void> {
  fixture = await createDurableFlowHarness(join(directory, 'workspace.sqlite'), script);
  fixture.db.prepare('INSERT INTO projects (id, name, created_at, updated_at) VALUES (?, ?, 1, 1)').run('project-1', '项目');
  const app = express();
  app.post('/api/v1/conversation/runs/:runId/cancel', (_req, res, next) => {
    if (failCancellation) res.status(503).json({ success: false, error: 'host unavailable' });
    else next();
  });
  app.use('/api/v1/conversation', createConversationFlowRouter(fixture.flow));
  server = createServer(app);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Missing HTTP port');
  baseUrl = `http://127.0.0.1:${address.port}`;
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

/** 按开始先后列出对话的运行终态。 */
async function rootRuns(conversationId: string): Promise<string[]> {
  return (await fixture.runtime.supervisor.findByConversation(conversationId))
    .sort((left, right) => left.startedAt - right.startedAt)
    .map(run => run.status);
}

async function savedAnswers(conversationId: string): Promise<string[]> {
  const { events } = await fixture.eventStore.readEvents(conversationId, { limit: 100 });
  return events.flatMap(event => (event.type === 'final_answer' ? [event.content] : []));
}

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'linnya-annotation-replacement-'));
  failCancellation = false;
  setPluginRuntimeStateForTests({ installedPluginIds: ['platform'], enabledPluginIds: ['platform'] });
  installRecoveryModelFixture();
  setActivePinia(createPinia());
});

afterEach(async () => {
  server.closeAllConnections();
  await new Promise<void>(resolve => server.close(() => resolve()));
  fixture.close();
  resetAgentRuntimeSingletonsForTest();
  clearPluginRuntimeStateForTests();
  vi.restoreAllMocks();
  rmSync(directory, { recursive: true, force: true });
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
    expect(await rootRuns('conversation-a')).toEqual(['cancelled', 'completed']);
    expect(await savedAnswers('conversation-a')).toEqual(['新的回答']);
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

    expect(await rootRuns('conversation-a')).toEqual(['cancelled']);
    expect(await savedAnswers('conversation-a')).toEqual([]);
    expect(await rootRuns('conversation-b')).toEqual(['completed']);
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

    expect(await rootRuns('conversation-a')).toEqual(['cancelled', 'completed']);
    expect(await savedAnswers('conversation-a')).toEqual(['新的回答']);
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

    expect(await rootRuns('conversation-a')).toEqual(['cancelled', 'completed']);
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

    failCancellation = true;
    const rejected = annotationEditor();
    await askAi('新的问题', rejected);
    expect(rejected.errors).toHaveLength(1);
    expect(await rootRuns('conversation-a')).toEqual(['running']);
    expect(useInteractiveRunStore().snapshotFor('conversation-a')).toMatchObject({ status: 'running' });

    failCancellation = false;
    const retried = annotationEditor();
    await askAi('新的问题', retried);
    old.release();
    await oldRun;
    expect(await rootRuns('conversation-a')).toEqual(['cancelled', 'completed']);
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
    const chatting = fixture.flow.next({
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

    expect(await rootRuns('conversation-a')).toEqual(['completed']);
    expect(await savedAnswers('conversation-a')).toEqual(['正文回复']);
  });

  it('对话被删除后本地连接断开，批注占用释放，旧结果不再写进批注', async () => {
    const old = heldAnswer('旧的回答');
    await startHost([old.turn]);
    openConversation('conversation-a');
    const first = annotationEditor();
    const oldRun = askAi('旧的问题', first);
    await old.entered;

    // 与正式删除同序：Host 先停下该对话的全部运行，前端再丢弃本地状态。
    const { run } = await fixture.flow.getActiveForegroundRun('conversation-a');
    if (!run) throw new Error('Expected admitted annotation run');
    await fixture.flow.cancelRun(run.run_id, 'conversation-a', 'conversation deleted');
    useInteractiveRunStore().forgetConversation('conversation-a');
    await oldRun;

    expect(old.isAborted()).toBe(true);
    expect(first.written).toEqual([]);
    expect(useAnnotationRunExecutionStore()).toMatchObject({
      isStreaming: false, currentAbortController: null, foregroundTransport: null,
    });
  });
});

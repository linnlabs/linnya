// @vitest-environment jsdom
import { computed, effectScope, ref } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DocumentCommentAgentRunSchema, WorkspaceMutationEventSchema, type DocumentCommentAgentRun, type WorkspaceMutationEvent } from '@app/schemas';
import { useNotificationStore } from '@/app/notification';
import type { CommentAgentDirectory } from '../definitions/commentAgents';
import type { DocumentCommentsController } from '../definitions/documentCommentsController';
import { readDocumentCommentAgentRuns, registerDocumentComments } from '../registry/openDocumentComments';
import { useCommentDraftStore } from '../store/commentDraftStore';
import { useCommentThreadActions } from './useCommentThreadActions';

/** 把评论交给 Agent 的整条路：真实的评论操作、登记和处理状态，只把后端换成可控的。 */

const MODEL = { modelId: 'model-1', reasoningEffort: 'high' as const };
const DIRECTORY: CommentAgentDirectory = {
  choices: [
    { agentId: 'default', name: 'Linnya Agent', isDefault: true },
    { agentId: 'review', name: '审阅', isDefault: false },
    { agentId: 'review-copy', name: '审阅', isDefault: false },
  ],
  modelForAgent: () => MODEL,
  modelMissingText: '暂无可用模型',
  nameAgent: agentId => agentId,
};
const run = (threadId: string, agentId: string, status: string) => DocumentCommentAgentRunSchema.parse({
  threadId, agentId, conversationId: `conv-${threadId}`, status,
});
const running = (threadId: string, agentId = 'default') => run(threadId, agentId, 'running');

type Reply = { success: true; runs: readonly DocumentCommentAgentRun[] } | { success: false; code: string };
const backend = {
  steps: [] as string[],
  start: vi.fn<(request: unknown) => Promise<Reply>>(),
  stop: vi.fn<(request: unknown) => Promise<Reply>>(),
  list: vi.fn<(request: unknown) => Promise<Reply>>(),
  listeners: new Set<(event: WorkspaceMutationEvent) => void>(),
  changed(documentId: string) {
    const event = WorkspaceMutationEventSchema.parse({
      type: 'workspace.comments.updated', projectId: null, documentId, nodeType: 'document', mutationId: 'm1',
    });
    for (const listener of this.listeners) listener(event);
  },
};

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}
const settle = () => new Promise<void>(resolve => { setTimeout(resolve, 0); });
const closers: (() => void)[] = [];

function openDocument(documentId: string, overrides: Partial<DocumentCommentsController> = {}, agents = DIRECTORY) {
  const done = { ok: true as const };
  const controller: DocumentCommentsController = {
    documentId,
    loadState: computed(() => 'ready'),
    threads: computed(() => []),
    activeThreadId: ref(null),
    create: async () => done,
    reply: vi.fn(async () => { backend.steps.push('写下'); return done; }),
    edit: async () => done,
    remove: async () => done,
    restore: async () => done,
    setResolved: async () => done,
    whenSaved: vi.fn(async () => { backend.steps.push('存好'); return true; }),
    reveal: async () => true,
    ...overrides,
  };
  const close = registerDocumentComments(controller);
  const scope = effectScope();
  const actions = scope.run(() => useCommentThreadActions(controller, agents))!;
  closers.push(() => { close(); scope.stop(); });
  const runs = readDocumentCommentAgentRuns(controller);
  return {
    actions, controller, close,
    states: () => Object.fromEntries([...runs.states].map(([id, state]) => [id, state.status])),
    state: (threadId: string) => runs.states.get(threadId),
    reply: async (body: string, threadId = 't1') => {
      const result = vi.fn();
      await actions.threadEvents.reply({ threadId, body, done: result });
      await settle();
      return result;
    },
  };
}

beforeEach(() => {
  setActivePinia(createPinia());
  backend.steps = [];
  backend.listeners.clear();
  backend.list.mockReset().mockResolvedValue({ success: true, runs: [] });
  backend.stop.mockReset().mockResolvedValue({ success: true, runs: [] });
  backend.start.mockReset().mockImplementation(async () => {
    backend.steps.push('开始');
    return { success: true, runs: [running('t1')] };
  });
  vi.stubGlobal('electronAPI', {
    invoke: (channel: string, request: unknown) => {
      if (channel.endsWith(':start')) return backend.start(request);
      return channel.endsWith(':stop') ? backend.stop(request) : backend.list(request);
    },
    onWorkspaceMutation: (listener: (event: WorkspaceMutationEvent) => void) => {
      backend.listeners.add(listener);
      return () => backend.listeners.delete(listener);
    },
  });
});

afterEach(() => {
  for (const close of closers.splice(0)) close();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('回复里 @ 一个 Agent', () => {
  it('先写下、存好，再带着这个 Agent 和当前模型开始；没有 @ 或 @ 被删掉时只存不交', async () => {
    const page = openDocument('doc');
    const done = await page.reply('核对一下 @审阅');
    expect(done).toHaveBeenCalledWith({ ok: true });
    expect(backend.steps).toEqual(['写下', '存好', '开始']);
    expect(backend.start).toHaveBeenCalledWith({ documentId: 'doc', threadIds: ['t1'], agentId: 'review', ...MODEL, message: null });
    expect(page.states()).toEqual({ t1: 'running' });

    await page.reply('核对一下 @审', 't2');
    await page.reply('发到 zhang@审阅公司.com', 't2');
    expect(backend.start).toHaveBeenCalledTimes(1);
  });

  it('重名时用名单里选的那个；手打出来又没选过时用排在前面的', async () => {
    const page = openDocument('doc');
    backend.start.mockResolvedValue({ success: true, runs: [] });
    useCommentDraftStore().setPickedAgent('t1', 'review-copy');
    await page.reply('@审阅 看看');
    await page.reply('@linnya agent 看看', 't2');
    expect(backend.start.mock.calls.map(([request]) => request)).toMatchObject([{ agentId: 'review-copy' }, { agentId: 'default' }]);
  });

  it('正在处理的讨论里再写一句只是普通回复', async () => {
    backend.list.mockResolvedValue({ success: true, runs: [running('t1')] });
    const page = openDocument('doc');
    await settle();
    await page.reply('@审阅 再看看');
    expect(page.controller.reply).toHaveBeenCalled();
    expect(backend.start).not.toHaveBeenCalled();
  });

  it('等保存和请求返回时已经显示在处理；没存上、后端拒绝、没有模型时评论还在，写明原因并能重试', async () => {
    const saving = deferred<boolean>();
    const page = openDocument('doc', { whenSaved: vi.fn().mockReturnValueOnce(saving.promise).mockResolvedValue(true) });
    const done = await page.reply('@审阅 看看');
    expect(done).toHaveBeenCalledWith({ ok: true });
    expect(page.states()).toEqual({ t1: 'starting' });
    saving.resolve(false);
    await settle();
    expect(page.state('t1')).toEqual({ threadId: 't1', agentId: 'review', status: 'not_started', reason: 'not_saved' });
    expect(backend.start).not.toHaveBeenCalled();
    // 原因就在那条评论上，不再另弹提示。
    expect(useNotificationStore().visible).toHaveLength(0);

    backend.start.mockResolvedValueOnce({ success: false, code: 'model_unavailable' });
    page.actions.threadEvents['retry-agent']({ threadId: 't1', agentId: 'review' });
    await settle();
    expect(page.state('t1')).toMatchObject({ status: 'not_started', reason: 'model_unavailable' });

    backend.start.mockResolvedValueOnce({ success: true, runs: [running('t1', 'review')] });
    page.actions.threadEvents['retry-agent']({ threadId: 't1', agentId: 'review' });
    await settle();
    expect(page.states()).toEqual({ t1: 'running' });

    const noModel = openDocument('no-model', {}, { ...DIRECTORY, modelForAgent: () => null });
    await noModel.reply('@审阅 看看');
    expect(noModel.controller.whenSaved).toHaveBeenCalled();
    expect(noModel.state('t1')).toMatchObject({ status: 'not_started', reason: 'model_missing' });
  });
});

describe('处理状态', () => {
  it('别处的变化会重读，写回后这一行消失；没变化的讨论沿用原来的状态对象', async () => {
    backend.list.mockResolvedValueOnce({ success: true, runs: [running('t1'), running('t2')] });
    const page = openDocument('doc');
    await settle();
    const kept = page.state('t2');
    backend.list.mockResolvedValueOnce({ success: true, runs: [running('t2')] });
    backend.changed('other');
    backend.changed('doc');
    await settle();
    expect(backend.list).toHaveBeenCalledTimes(2);
    expect(page.states()).toEqual({ t2: 'running' });
    expect(page.state('t2')).toBe(kept);
  });

  it('停止后换成返回的状态；停止之前发出的读取晚到时不会把它改回正在处理', async () => {
    backend.list.mockResolvedValueOnce({ success: true, runs: [running('t1')] });
    const page = openDocument('doc');
    await settle();
    const late = deferred<Reply>();
    const stopped = run('t1', 'default', 'stopped');
    backend.list.mockReturnValueOnce(late.promise).mockResolvedValue({ success: true, runs: [stopped] });
    backend.changed('doc');
    backend.stop.mockResolvedValueOnce({ success: true, runs: [stopped] });
    await page.actions.threadEvents['stop-agent']('t1');
    expect(page.states()).toEqual({ t1: 'stopped' });
    late.resolve({ success: true, runs: [running('t1')] });
    await settle();
    expect(page.states()).toEqual({ t1: 'stopped' });
  });

  it('文档关掉后晚到的结果不写，也不影响新打开的文档', async () => {
    const starting = deferred<Reply>();
    backend.start.mockReturnValueOnce(starting.promise);
    const old = openDocument('doc');
    await old.reply('@审阅 看看');
    old.close();
    const next = openDocument('other');
    starting.resolve({ success: true, runs: [running('t1', 'review')] });
    await settle();
    expect(old.states()).toEqual({ t1: 'starting' });
    expect(next.states()).toEqual({});
    expect(backend.listeners.size).toBe(1);
  });
});

it('一次交几条带一句说明，失败只提示一次；只剩一条时和在评论里 @ 一样', async () => {
  const page = openDocument('doc');
  await page.actions.handOver({ threadIds: ['t1', 't2'], agentId: 'review' });
  expect(backend.start).toHaveBeenLastCalledWith({
    documentId: 'doc', threadIds: ['t1', 't2'], agentId: 'review', ...MODEL, message: '处理这份文档里的 2 条评论。',
  });

  backend.list.mockResolvedValue({ success: true, runs: [running('t1')] });
  backend.start.mockResolvedValueOnce({ success: false, code: 'start_failed' });
  await page.actions.handOver({ threadIds: ['t3', 't4'], agentId: 'review' });
  expect(page.states()).toEqual({ t1: 'running' });
  expect(useNotificationStore().visible.map(item => item.type)).toEqual(['error']);

  await page.actions.handOver({ threadIds: ['t5'], agentId: 'review' });
  expect(backend.start).toHaveBeenLastCalledWith(expect.objectContaining({ threadIds: ['t5'], message: null }));
});

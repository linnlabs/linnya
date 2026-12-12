import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { RECORD_CLAIM_REVOCATION_CHANNEL, isClaimRevocationNotice, type RecordClaimRevocationTarget } from '@app/schemas';
import { RunIdSchema, type RoutedRuntimeEvent, type SSEUserInputEvent } from '@linnlabs/linnkit/contracts';
import { resetAgentRuntimeSingletonsForTest } from 'src/electron-main/services/agentRuntimeSingletons';
import { readStoredCommandActor, withActionActor } from 'src/domains/action-ledger';
import { clearBackendPluginIpcHandlersForPlugin, registerBackendPluginIpcHandler } from '@plugin/backend/pluginIpcRuntime';
import { EditFileTool } from 'src/tools/workspace/edit_file/EditFileTool';
import { AskTool } from 'src/tools/agent_control/ask/AskTool';
import { backendPluginRegistry } from '../../../plugin-registry/registry';
import { adaptDocumentTypeBackendDatabase } from '../../../plugin-registry/documentTypeBackendDatabaseAdapter';
import { clearPluginRuntimeStateForTests, setPluginRuntimeStateForTests } from '../../../plugin-registry/pluginRuntimeState';
import { arrangeRecords } from '../../../application/semantic-records/__tests__/recordPortFixture';
import { createBackendRendererRequestRegistry } from '../../backend-renderer-requests';
import { registerPluginInvokeRequest } from '../../backend-renderer-requests/orchestration/registerPluginInvokeRequest';
import { readTail, readTurnIndex } from '../../persistence/event-store/ui-projection/sqliteUiMessagesReader';
import { SqliteExecutionCommit } from '../../persistence/execution-commit';
import { SqliteCheckpointer } from '../../persistence/checkpointer';
import { createDurableFlowHarness, installRecoveryModelFixture } from '../__test-helpers__/createDurableFlowHarness';
import type { ConversationRealtimeEvent } from '../flow.schemas';

type Harness = Awaited<ReturnType<typeof createDurableFlowHarness>>;
const conversationId = 'completed-task-author';
const pluginId = 'claim-revocation-flow-fixture';
const channel = 'review';
const firstNotice = '任务「第04章」被改为待办，你的领取已结束。';
const secondNotice = '任务「第05章」被改为待办，你的领取已结束。';
const edit = { toolCalls: [{ id: 'edit-chapter', name: 'edit_file', arguments: {
  locator: 'workspace:/chapter.md', old_string: 'before', new_string: 'after',
} }] };
let directory: string;
let fixture: Harness | undefined;

beforeAll(() => {
  backendPluginRegistry.register({ meta: { id: pluginId, name: 'Review', version: '1.0.0', description: 'Review fixture',
    developer: 'Fixture', builtin: true }, ipc: { channels: [channel], register() {} } });
});

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'linnya-claim-notice-'));
  setPluginRuntimeStateForTests({ installedPluginIds: ['platform', pluginId], enabledPluginIds: ['platform', pluginId] });
  installRecoveryModelFixture();
});

afterEach(() => {
  fixture?.close();
  fixture = undefined;
  clearBackendPluginIpcHandlersForPlugin(pluginId);
  resetAgentRuntimeSingletonsForTest();
  clearPluginRuntimeStateForTests();
  vi.restoreAllMocks();
  rmSync(directory, { recursive: true, force: true });
});

function barrier() {
  let resolve: (() => void) | undefined;
  const promise = new Promise<void>(done => { resolve = done; });
  if (!resolve) throw new Error('Promise executor did not run');
  return { promise, resolve };
}

function send(f: Harness, content: string, realtime: ConversationRealtimeEvent[] = [], replace?: string) {
  return f.flow.next({
    conversation_id: conversationId,
    new_events: [{ type: 'user_input', content, source: 'user', timestamp: Date.now(),
      ...(replace ? { id: replace, attachment_selection: { mode: 'preserve' } } : {}),
    }],
    options: { promptKey: 'default', model_id: 'scripted-test-model',
      ...(replace ? { truncateFromMessageId: replace, truncateReason: 'edit' } : {}),
    },
  }, event => realtime.push(event));
}

function createReview(f: Harness, runId: string, notices: readonly string[], stopActiveRun = false) {
  const { port, project, containerId } = arrangeRecords(f.db);
  const actor = readStoredCommandActor(f.db, runId, conversationId);
  expect(actor.kind).toBe('run');
  const targets = notices.map((notice, index): RecordClaimRevocationTarget => {
    const created = port.write({ kind: 'create', containerId, expectedRevision: 0, positionKey: `a${index}`, cells: {} });
    if (created.kind !== 'written') throw new Error('Fixture could not create a record');
    const { id, revision } = created.receipt;
    expect(withActionActor(actor, () => port.write({ kind: 'claim', id, expectedRevision: revision })).kind).toBe('written');
    return { projectId: project, id, expectedRevision: revision + 1, notice, stopActiveRun };
  });
  const registry = createBackendRendererRequestRegistry();
  registerPluginInvokeRequest(registry, () => f.db, async (runId, conversation) => {
    await f.flow.cancelRun(runId, conversation, 'record_claim_revoked');
  });
  const db = adaptDocumentTypeBackendDatabase(f.db);
  registerBackendPluginIpcHandler(pluginId, channel, (event, abort) => db.transaction(() => {
    const results = targets.map(target => port.revokeClaim(event, { ...target, cells: {} }).kind);
    if (abort) throw new Error('撤销审核');
    return results;
  }).immediate());
  const context = { rendererSessionId: 'fixture-window', signal: new AbortController().signal };
  const request = (abort: boolean) => [{ pluginId, channel, target: targets, payload: abort }];
  return {
    invoke: (abort = false) => registry.invoke(RECORD_CLAIM_REVOCATION_CHANNEL, request(abort), context),
    invokeWithoutGesture: () => registry.invoke('plugin:invoke', request(false), context),
    stillBlocked: () => withActionActor(actor, () => targets.map(({ id, expectedRevision }) =>
      port.write({ kind: 'release', id, expectedRevision: expectedRevision + 1 }).kind)),
  };
}

function realtimeNotices(events: readonly ConversationRealtimeEvent[]) {
  return events.filter((event): event is SSEUserInputEvent => event.type === 'user_input').filter(event => isClaimRevocationNotice(event.metadata));
}

function modelMessages(f: Harness, call: number) {
  const modelCall = f.ai.getCalls()[call];
  if (!modelCall) throw new Error(`Expected model call ${call}`);
  return JSON.stringify(modelCall.messages);
}

async function expectTimeline(f: Harness, realtime: readonly ConversationRealtimeEvent[], expected: readonly string[]) {
  const { events } = await f.eventStore.readEvents(conversationId, { limit: 100 });
  const facts = events.filter((event): event is Extract<RoutedRuntimeEvent, { type: 'user_input' }> => event.type === 'user_input')
    .filter(event => isClaimRevocationNotice(event.metadata));
  expect(facts.map(event => event.raw_content)).toEqual(expected);
  const live = realtimeNotices(realtime);
  expect(live.map(event => [event.id, event.content, event.run_id])).toEqual(facts.map(event => [event.id, event.raw_content, event.run_id]));

  const tail = readTail(f.db, conversationId, 100);
  if (tail.status !== 'ready') throw new Error('Expected ready conversation history');
  expect(tail.messages.filter(row => row.message_type === 'user_input' && isClaimRevocationNotice(row.payload))
    .map(row => [row.message_id, row.content, row.run_id])).toEqual(live.map(event => [event.id, event.content, event.run_id]));
  const turns = readTurnIndex(f.db, conversationId);
  if (turns.status !== 'ready') throw new Error('Expected ready turn index');
  expect(turns.turns.every(turn => !facts.some(fact => fact.id === turn.anchor_message_id))).toBe(true);
}

it('工具批次结束并成功提交后，按撤回顺序向模型与时间线送达通知', async () => {
  const toolEntered = barrier();
  const finishTool = barrier();
  const noticeCommitEntered = barrier();
  const finishNoticeCommit = barrier();
  const writer = SqliteExecutionCommit.prototype.forExecution;
  vi.spyOn(SqliteExecutionCommit.prototype, 'forExecution').mockImplementation(function (this: SqliteExecutionCommit, run, execution) {
    const write = writer.call(this, run, execution);
    return async input => {
      if (input.events.some(({ event }) => isClaimRevocationNotice(event.metadata))) {
        noticeCommitEntered.resolve();
        await finishNoticeCommit.promise;
      }
      return write(input);
    };
  });
  const tool = new EditFileTool();
  vi.spyOn(tool, 'run').mockImplementation(async () => {
    toolEntered.resolve();
    await finishTool.promise;
    return JSON.stringify({ observation: 'Chapter tool result', data: {} });
  });
  const f = fixture = await createDurableFlowHarness(join(directory, 'workspace.sqlite'), [edit, { contentChunks: ['收到'] }], [tool]);
  const realtime: ConversationRealtimeEvent[] = [];
  const reply = send(f, '编写第04章', realtime);
  try {
    await Promise.race([toolEntered.promise, reply]);
    const { run } = await f.flow.getActiveForegroundRun(conversationId);
    if (!run) throw new Error('Expected active run');
    const review = createReview(f, run.run_id, [firstNotice, secondNotice]);
    expect(await review.invokeWithoutGesture()).toEqual(['user_interface_required', 'user_interface_required']);
    expect(await review.invoke()).toEqual(['written', 'written']);
    expect(review.stillBlocked()).toEqual(['claim_revoked', 'claim_revoked']);
    finishTool.resolve();
    await Promise.race([noticeCommitEntered.promise, reply]);
    expect(f.ai.getCalls()).toHaveLength(1);
    expect(realtimeNotices(realtime)).toEqual([]);
    await expectTimeline(f, realtime, []);
  } finally {
    finishTool.resolve();
    finishNoticeCommit.resolve();
    await reply;
  }
  const prompt = modelMessages(f, 1);
  expect(prompt.split(firstNotice)).toHaveLength(2);
  expect(prompt.split(secondNotice)).toHaveLength(2);
  expect(prompt.indexOf('Chapter tool result')).toBeGreaterThan(-1);
  expect(prompt.indexOf(firstNotice)).toBeGreaterThan(prompt.indexOf('Chapter tool result'));
  expect(prompt.indexOf(secondNotice)).toBeGreaterThan(prompt.indexOf(firstNotice));
  await expectTimeline(f, realtime, [firstNotice, secondNotice]);
  expect((await f.eventStore.getConversationMetadata(conversationId))?.user_message_count).toBe(1);
});

it('checkpoint 写入失败会回滚通知事实，下一次新 run 仍能送达', async () => {
  const save = SqliteCheckpointer.prototype.saveInTransaction;
  const failNoticeCheckpoint = vi.spyOn(SqliteCheckpointer.prototype, 'saveInTransaction').mockImplementation(function (this: SqliteCheckpointer, key, state) {
    if (state.local?.history?.some(event => isClaimRevocationNotice(event.metadata))) {
      throw new Error('工具边界写入失败');
    }
    save.call(this, key, state);
  });
  const toolEntered = barrier();
  const finishTool = barrier();
  const tool = new EditFileTool();
  vi.spyOn(tool, 'run').mockImplementation(async () => {
    toolEntered.resolve();
    await finishTool.promise;
    return JSON.stringify({ observation: 'Done', data: {} });
  });
  const f = fixture = await createDurableFlowHarness(join(directory, 'workspace.sqlite'), [edit, { contentChunks: ['收到'] }], [tool]);
  const realtime: ConversationRealtimeEvent[] = [];
  const reply = send(f, '编写第04章', realtime);
  try {
    await Promise.race([toolEntered.promise, reply]);
    const { run } = await f.flow.getActiveForegroundRun(conversationId);
    if (!run) throw new Error('Expected active run');
    expect(await createReview(f, run.run_id, [firstNotice]).invoke()).toEqual(['written']);
  } finally {
    finishTool.resolve();
    await expect(reply).rejects.toThrow('工具边界写入失败');
  }
  expect(f.ai.getCalls()).toHaveLength(1);
  await expectTimeline(f, realtime, []);
  failNoticeCheckpoint.mockRestore();
  await send(f, '继续', realtime);
  expect(modelMessages(f, 1).split(firstNotice)).toHaveLength(2);
  await expectTimeline(f, realtime, [firstNotice]);
});

it.each(['普通发送', '编辑重发'])('外层回滚不留下通知，重建 Host 后在%s时送达一次', async mode => {
  const file = join(directory, 'workspace.sqlite');
  const original = fixture = await createDurableFlowHarness(file, [{ contentChunks: ['初稿'] }]);
  const prior: ConversationRealtimeEvent[] = [];
  await send(original, '写一段', prior);
  const committed = prior.find(event => event.type === 'user_input_committed');
  const runs = await original.runtime.supervisor.findByConversation(conversationId);
  if (!runs[0] || !committed) throw new Error('Expected committed first run');
  const review = createReview(original, runs[0].runId, [firstNotice, secondNotice], true);
  expect(await review.invoke(true)).toMatchObject({ success: false, error: '撤销审核' });
  expect(await review.invoke()).toEqual(['written', 'written']);
  await expectTimeline(original, prior, []);
  original.close();
  fixture = undefined;
  resetAgentRuntimeSingletonsForTest();

  const f = fixture = await createDurableFlowHarness(file, [{ contentChunks: ['收到'] }, { contentChunks: ['明白'] }]);
  const realtime: ConversationRealtimeEvent[] = [];
  await send(f, '继续', realtime, mode === '编辑重发' ? committed.id : undefined);
  const prompt = modelMessages(f, 0);
  expect(prompt).toContain('继续');
  expect(prompt.split(firstNotice)).toHaveLength(2);
  expect(prompt.split(secondNotice)).toHaveLength(2);
  await send(f, '下一步', realtime);
  expect(modelMessages(f, 1).split(firstNotice)).toHaveLength(2);
  await expectTimeline(f, realtime, [firstNotice, secondNotice]);
});

it('当询问是本批最后一个工具时，通知随交互响应提交，在恢复后的首个模型请求中送达', async () => {
  const ask = { toolCalls: [{ id: 'ask-chapter', name: 'ask', arguments: {
    questions: [{ id: 'answer', type: 'text', question: '先写哪一章？' }],
  } }] };
  const f = fixture = await createDurableFlowHarness(join(directory, 'workspace.sqlite'), [ask, { contentChunks: ['收到'] }], [new AskTool()]);
  const realtime: ConversationRealtimeEvent[] = [];
  await send(f, '编写第04章', realtime);
  const { run } = await f.flow.getActiveForegroundRun(conversationId);
  const interaction = run?.pending_interaction;
  if (run?.status !== 'awaiting_user' || !interaction) throw new Error('Expected waiting interaction');
  expect(await createReview(f, run.run_id, [firstNotice]).invoke()).toEqual(['written']);
  await expectTimeline(f, realtime, []);

  const response = { answers: { answer: '第05章' } };
  await f.flow.respondInteraction({
    ...interaction,
    conversation_id: conversationId,
    tool_name: 'ask',
    observation: '第05章',
    data: response,
    interaction_status: 'submitted',
    interaction_submitted_at: Date.now(),
    interaction_response: response,
  }, event => realtime.push(event));

  const prompt = modelMessages(f, 1);
  expect(prompt.indexOf('第05章')).toBeGreaterThan(-1);
  expect(prompt.indexOf(firstNotice)).toBeGreaterThan(prompt.indexOf('第05章'));
  expect(prompt.split(firstNotice)).toHaveLength(2);
  await expectTimeline(f, realtime, [firstNotice]);
  expect(realtimeNotices(realtime)[0]?.run_id).toBe(run.run_id);
});

it('停答等待原 run 完成取消屏障，并在下一次接纳时送达通知', async () => {
  const entered = barrier();
  const aborted = barrier();
  const finishTool = barrier();
  const tool = new EditFileTool();
  vi.spyOn(tool, 'run').mockImplementation(async (_args, context) => {
    context.abortSignal?.addEventListener('abort', aborted.resolve, { once: true });
    entered.resolve();
    await finishTool.promise;
    throw new DOMException('Cancelled', 'AbortError');
  });
  const f = fixture = await createDurableFlowHarness(join(directory, 'workspace.sqlite'), [edit, { contentChunks: ['收到'] }], [tool]);
  const realtime: ConversationRealtimeEvent[] = [];
  const reply = send(f, '编写第04章', realtime);
  await Promise.race([entered.promise, reply]);
  const { run } = await f.flow.getActiveForegroundRun(conversationId);
  if (!run) throw new Error('Expected active run');
  const review = createReview(f, run.run_id, [firstNotice], true);
  let returned = false;
  const revoke = review.invoke().finally(() => { returned = true; });
  try {
    await Promise.race([aborted.promise, revoke]);
    expect(returned).toBe(false);
    expect(review.stillBlocked()).toEqual(['claim_revoked']);
  } finally {
    finishTool.resolve();
    await reply;
  }
  expect(await revoke).toEqual(['written']);
  expect((await f.runtime.supervisor.peek(RunIdSchema.parse(run.run_id)))?.status).toBe('cancelled');
  const { events } = await f.eventStore.readEvents(conversationId, { limit: 100 });
  expect(events).toContainEqual(expect.objectContaining({ type: 'tool_output', tool_call_id: 'edit-chapter', status: 'error' }));
  await expectTimeline(f, realtime, []);
  await send(f, '继续', realtime);
  expect(modelMessages(f, 1).split(firstNotice)).toHaveLength(2);
  await expectTimeline(f, realtime, [firstNotice]);
  expect(realtimeNotices(realtime)[0]?.run_id).not.toBe(run.run_id);
});

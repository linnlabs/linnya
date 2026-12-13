import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { RECORD_CLAIM_REVOCATION_CHANNEL, WorkspaceEditFileResultSchema, type RecordClaimRevocationTarget } from '@app/schemas';
import { RunIdSchema, type RoutedRuntimeEvent, type SSEContextInjectionEvent } from '@linnlabs/linnkit/contracts';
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
const summary = { key: 'fixture.claimEnded', params: { title: '仅向用户展示的标题' } };
const firstNotice = '任务「第04章」被改为待办，你的领取已结束。';
const secondNotice = '任务「第05章」被改为待办，你的领取已结束。';
const edit = { toolCalls: [{ id: 'edit-chapter', name: 'edit_file', arguments: {
  locator: 'workspace:/chapter.md', old_string: 'before', new_string: 'after',
} }] };
// 进程重建后，展开工具卡片仍须能按正式文档编辑合同读取整轮历史。
const editResult = JSON.stringify(WorkspaceEditFileResultSchema.parse({
  observation: 'Chapter tool result',
  data: {
    source_kind: 'workspace_vfs', locator: 'workspace:/chapter.md', inode: 'workspace:chapter',
    documentId: 'chapter', replaced: 1,
    node: {
      name: 'chapter.md', locator: 'workspace:/chapter.md', inode: 'workspace:chapter',
      type: 'document', source: 'workspace_node', is_virtual: false, parent_id: 'folder', updated_at: 1,
    },
  },
}));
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
    const results = targets.map(target => port.revokeClaim(event, { ...target, summary, cells: {} }).kind);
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
  return events.filter((event): event is SSEContextInjectionEvent => event.type === 'context_injection');
}

function modelMessages(f: Harness, call: number) {
  const modelCall = f.ai.getCalls()[call];
  if (!modelCall) throw new Error(`Expected model call ${call}`);
  return JSON.stringify(modelCall.messages);
}

function expectModelNotices(f: Harness, call: number, expected: readonly string[]) {
  const messages = f.ai.getCalls()[call].messages;
  expect(modelMessages(f, call)).not.toContain(summary.key);
  expect(modelMessages(f, call)).not.toContain(summary.params.title);
  const notifications = messages.filter(message => message.role === 'user')
    .filter(message => message.content.some(block => block.type === 'text' && block.text.includes('<system-notification')));
  expect(notifications.map(({ role, content }) => ({ role, content }))).toEqual(expected.map(text => ({
    role: 'user', content: [{ type: 'text', text: `<system-notification source="host">\n${text}\n</system-notification>` }],
  })));
}

async function expectTimeline(f: Harness, realtime: readonly ConversationRealtimeEvent[], expected: readonly string[], delivery: 'run_start' | 'mid_run' = 'run_start') {
  const { events } = await f.eventStore.readEvents(conversationId, { limit: 100 });
  const facts = events.filter((event): event is Extract<RoutedRuntimeEvent, { type: 'context_injection' }> => event.type === 'context_injection');
  expect(facts.map(event => event.content)).toEqual(expected);
  const live = realtimeNotices(realtime);
  const identity = (event: SSEContextInjectionEvent) => [event.id, event.content, event.run_id, event.delivery];
  expect(live.map(identity)).toEqual(facts.map(identity));
  for (const event of [...facts, ...live]) {
    expect(event).toMatchObject({ source: 'host', delivery, fence_kind: 'host-notification', attrs: { summary } });
    expect(events.some(input => input.type === 'user_input' && input.content.includes(event.content))).toBe(false);
  }
  const tail = readTail(f.db, conversationId, 100);
  if (tail.status !== 'ready') throw new Error('Expected ready conversation history');
  expect(tail.messages.filter(row => row.message_type === 'context_injection')
    .map(row => [row.message_id, row.content, row.run_id, row.payload.delivery, row.role, row.payload.summary]))
    .toEqual(live.map(event => [event.id, '', event.run_id, event.delivery, 'system', summary]));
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
      if (input.events.some(({ event }) => event.type === 'context_injection')) {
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
    return editResult;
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
  expectModelNotices(f, 1, [firstNotice, secondNotice]);
  await expectTimeline(f, realtime, [firstNotice, secondNotice], 'mid_run');
  expect((await f.eventStore.getConversationMetadata(conversationId))?.user_message_count).toBe(1);
});

it('checkpoint 写入失败会回滚通知事实，下一次新 run 仍能送达', async () => {
  const save = SqliteCheckpointer.prototype.saveInTransaction;
  const failNoticeCheckpoint = vi.spyOn(SqliteCheckpointer.prototype, 'saveInTransaction').mockImplementation(function (this: SqliteCheckpointer, key, state) {
    if (state.local?.history?.some(event => event.type === 'context_injection')) {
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
    return editResult;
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
  expectModelNotices(f, 1, [firstNotice]);
  await expectTimeline(f, realtime, [firstNotice]);
});

it('空闲时撤回，起点断点提交失败后保留通知身份，下次在首问之后送达一次', async () => {
  const f = fixture = await createDurableFlowHarness(join(directory, 'workspace.sqlite'), [
    { contentChunks: ['初稿'] }, { contentChunks: ['收到'] },
  ]);
  const realtime: ConversationRealtimeEvent[] = [];
  await send(f, '写一段', realtime);
  const [run] = await f.runtime.supervisor.findByConversation(conversationId);
  expect(await createReview(f, run.runId, [firstNotice]).invoke()).toEqual(['written']);
  const save = SqliteCheckpointer.prototype.saveInTransaction;
  let attemptedId: string | undefined;
  const failure = vi.spyOn(SqliteCheckpointer.prototype, 'saveInTransaction').mockImplementation(function (this: SqliteCheckpointer, key, state) {
    const notice = state.local?.history?.find(event => event.type === 'context_injection');
    if (notice) {
      attemptedId = notice.id;
      throw new Error('初始断点写入失败');
    }
    save.call(this, key, state);
  });
  await expect(send(f, '再写一段', realtime)).rejects.toThrow('初始断点写入失败');
  expect(attemptedId).toBeDefined();
  expect(f.ai.getCalls()).toHaveLength(1);
  await expectTimeline(f, realtime, []);
  failure.mockRestore();
  await send(f, '继续写作', realtime);
  expectModelNotices(f, 1, [firstNotice]);
  const prompt = modelMessages(f, 1);
  expect(prompt.indexOf('继续写作')).toBeGreaterThan(-1);
  expect(prompt.indexOf(firstNotice)).toBeGreaterThan(prompt.indexOf('继续写作'));
  expect(realtimeNotices(realtime).map(event => event.id)).toEqual([attemptedId]);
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
  expectModelNotices(f, 0, [firstNotice, secondNotice]);
  await send(f, '下一步', realtime);
  expectModelNotices(f, 1, [firstNotice, secondNotice]);
  expect(modelMessages(f, 1).split(firstNotice)).toHaveLength(2);
  await expectTimeline(f, realtime, [firstNotice, secondNotice]);
});

it.each([false, true])('交互恢复仅在整批工具结算时取通知，另有工具待执行=%s', async hasMoreTools => {
  const ask = { toolCalls: [{ id: 'ask-chapter', name: 'ask', arguments: {
    questions: [{ id: 'answer', type: 'text', question: '先写哪一章？' }],
  } }] };
  const tool = new EditFileTool();
  vi.spyOn(tool, 'run').mockResolvedValue(editResult);
  const f = fixture = await createDurableFlowHarness(join(directory, 'workspace.sqlite'), [
    { toolCalls: hasMoreTools ? [...ask.toolCalls, ...edit.toolCalls] : ask.toolCalls },
    { contentChunks: ['收到'] }, { contentChunks: ['继续'] },
  ], [new AskTool(), tool]);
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
  if (hasMoreTools) {
    expectModelNotices(f, 1, [firstNotice]);
    expect(prompt.indexOf('Chapter tool result')).toBeGreaterThan(-1);
    expect(prompt.indexOf(firstNotice)).toBeGreaterThan(prompt.indexOf('Chapter tool result'));
    await expectTimeline(f, realtime, [firstNotice], 'mid_run');
    return;
  }
  expectModelNotices(f, 1, []);
  await expectTimeline(f, realtime, []);
  await send(f, '继续', realtime);
  expectModelNotices(f, 2, [firstNotice]);
  await expectTimeline(f, realtime, [firstNotice]);
});

it('暂停期间撤回，继续后在首批工具结算时送达，保留用户插话的独立身份', async () => {
  const tool = new EditFileTool();
  const entered = barrier();
  const finish = barrier();
  vi.spyOn(tool, 'run').mockImplementation(async () => {
    entered.resolve();
    await finish.promise;
    return editResult;
  });
  const f = fixture = await createDurableFlowHarness(join(directory, 'workspace.sqlite'), [
    { throwAfterEvents: new Error('Network interruption') }, edit, { contentChunks: ['收到'] },
  ], [tool]);
  const realtime: ConversationRealtimeEvent[] = [];
  await send(f, '编写第04章', realtime);
  const { run } = await f.flow.getActiveForegroundRun(conversationId);
  if (!run?.pause?.settled || !run.execution_id) throw new Error('Expected durable pause');
  expect(await createReview(f, run.run_id, [firstNotice]).invoke()).toEqual(['written']);
  const continuing = f.flow.continueRun(run.run_id, {
    conversation_id: conversationId, expected_execution_id: run.execution_id,
    expected_updated_at: run.pause.updated_at,
  }, event => realtime.push(event));
  const steer = '只写提纲';
  try {
    await Promise.race([entered.promise, continuing]);
    expectModelNotices(f, 1, []);
    expect(await f.flow.steerRun(run.run_id, {
      conversation_id: conversationId, input_id: 'evt_steer_after_pause', content: steer,
    })).toMatchObject({ accepted: true });
  } finally {
    finish.resolve();
    await continuing;
  }
  expectModelNotices(f, 2, [firstNotice]);
  expect(modelMessages(f, 2).indexOf(steer)).toBeGreaterThan(modelMessages(f, 2).indexOf(firstNotice));
  expect(realtime.filter(event => event.type === 'user_input' || event.type === 'context_injection'))
    .toMatchObject([{ type: 'context_injection', content: firstNotice }, { type: 'user_input', content: steer }]);
  await expectTimeline(f, realtime, [firstNotice], 'mid_run');
  expect((await f.eventStore.getConversationMetadata(conversationId))?.user_message_count).toBe(2);
});

it('停答等待原 run 完成取消屏障，并在下一次回复起点送达通知', async () => {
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
  expectModelNotices(f, 1, [firstNotice]);
  await expectTimeline(f, realtime, [firstNotice]);
  expect(realtimeNotices(realtime)[0]?.run_id).not.toBe(run.run_id);
});

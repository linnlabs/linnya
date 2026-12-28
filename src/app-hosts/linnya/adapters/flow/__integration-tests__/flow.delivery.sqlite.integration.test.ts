import { createConversationDelegationRuntime } from '../../conversation-delegation';
import { SqliteCheckpointer } from '../../persistence/checkpointer';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { resetAgentRuntimeSingletonsForTest } from 'src/electron-main/services/agentRuntimeSingletons';
import { createWorkspaceWriteTransaction } from 'src/infra/sqlite/workspaceWriteTransaction';
import {
  clearPluginRuntimeStateForTests,
  setPluginRuntimeStateForTests,
} from '../../../plugin-registry/pluginRuntimeState';
import {
  createDurableFlowHarness,
  installRecoveryModelFixture,
} from '../__test-helpers__/createDurableFlowHarness';
import { createConversationDeliveryStore } from '../../persistence/conversation-delivery';

let directory: string;
let fixture: Awaited<ReturnType<typeof createDurableFlowHarness>> | undefined;
beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'linnya-delivery-'));
  setPluginRuntimeStateForTests({
    installedPluginIds: ['platform'],
    enabledPluginIds: ['platform'],
  });
  installRecoveryModelFixture();
});
let host: ReturnType<typeof createConversationDelegationRuntime> | undefined;
async function close() {
  await host?.stop();
  host = undefined;
  fixture?.close();
  fixture = undefined;
  resetAgentRuntimeSingletonsForTest();
}
afterEach(async () => {
  await close();
  clearPluginRuntimeStateForTests();
  vi.restoreAllMocks();
  rmSync(directory, { recursive: true, force: true });
});

it('首次回复只用持久围栏，用户计数为零，事务回滚不产生送达', async () => {
  const f = (fixture = await createDurableFlowHarness(join(directory, 'workspace.sqlite'), [
    { contentChunks: ['收到'] },
  ]));
  const store = createConversationDeliveryStore(f.db);
  const conversationId = 'receiver';
  await f.eventStore.ensureConversation(conversationId, []);
  const item = {
    id: 'answer',
    conversationId,
    timing: 'next_step',
    source: 'decision_answer',
    content: 'User chose option two.',
    summary: { key: 'decision.choice', params: { choice: 2 } },
  } as const;
  expect(() =>
    createWorkspaceWriteTransaction(f.db, () => {
      store.enqueueInTransaction(item);
      throw new Error('rollback');
    })()
  ).toThrow('rollback');
  expect(store.read([item.id]).size).toBe(0);
  createWorkspaceWriteTransaction(f.db, () => {
    store.enqueueInTransaction(item);
    store.enqueueInTransaction(item);
  })();
  const { runId } = await f.flow.nextDetached(
    {
      conversation_id: conversationId,
      new_events: [],
      options: {
        execution_start_node: 'llm',
        promptKey: 'default',
        model_id: 'scripted-test-model',
      },
    },
    {
      eventIds: store.batch(conversationId).map(row => row.eventId),
      content: item.content,
      commitInTransaction: () => undefined,
    }
  );
  await vi.waitFor(async () =>
    expect((await f.flow.getForegroundRunSettlement(conversationId, runId)).run?.status).toBe(
      'completed'
    )
  );
  expect(store.read([item.id]).get(item.id)).toEqual({ state: 'delivered', runId });
  expect(JSON.stringify(f.ai.getCalls()[0].messages).split(item.content)).toHaveLength(2);
  expect(
    f.db
      .prepare('SELECT user_message_count FROM conversations WHERE conversation_id=?')
      .get(conversationId)
  ).toEqual({ user_message_count: 0 });
  // 没有用户消息，这一轮由这条提醒开启：界面按它划分轮次，结算也写在它上面。
  expect(
    f.db
      .prepare(
        `SELECT role, json_extract(payload_json,'$.opens_turn') AS opens,
          json_extract(payload_json,'$.agent_work.outcome') AS outcome
        FROM conversation_ui_messages WHERE message_type='context_injection'`
      )
      .all()
  ).toEqual([{ role: 'system', opens: 1, outcome: 'completed' }]);
});

it('首批通知的断点失败则事件和送达标记一起回滚，恢复原轮仍使用原通知身份', async () => {
  const f = (fixture = await createDurableFlowHarness(join(directory, 'workspace.sqlite'), [
    { contentChunks: ['Resumed'] },
  ]));
  const store = createConversationDeliveryStore(f.db);
  const conversationId = 'rollback';
  await f.eventStore.ensureConversation(conversationId, []);
  createWorkspaceWriteTransaction(f.db, () =>
    store.enqueueInTransaction({
      id: 'choice',
      conversationId,
      source: 'decision_answer',
      timing: 'next_step',
      content: 'User chose the blue draft',
      summary: { key: 'decision.choice', params: {} },
    })
  )();
  const [item] = store.batch(conversationId);
  const failure = vi
    .spyOn(SqliteCheckpointer.prototype, 'saveInTransaction')
    .mockImplementation(() => {
      throw new Error('Checkpoint unavailable');
    });
  const active = await f.flow.nextDetached(
    {
      conversation_id: conversationId,
      new_events: [],
      options: {
        execution_start_node: 'llm',
        promptKey: 'default',
        model_id: 'scripted-test-model',
      },
    },
    {
      eventIds: [item.eventId],
      content: item.content,
      commitInTransaction: () => undefined,
    }
  );
  await vi.waitFor(async () =>
    expect((await f.flow.getActiveForegroundRun(conversationId)).run?.pause?.settled).toBe(true)
  );
  failure.mockRestore();
  expect(store.read([item.id]).get(item.id)).toEqual({ state: 'pending' });
  expect(f.db.prepare('SELECT id FROM events WHERE id=?').get(item.eventId)).toBeUndefined();
  const paused = (await f.flow.getActiveForegroundRun(conversationId)).run?.pause;
  if (!paused) throw new Error('Expected a pause');
  await f.flow.continueRunDetached(active.runId, {
    conversation_id: conversationId,
    expected_execution_id: active.executionId,
    expected_updated_at: paused.updated_at,
  });
  await vi.waitFor(async () =>
    expect(
      (await f.flow.getForegroundRunSettlement(conversationId, active.runId)).run?.status
    ).toBe('completed')
  );
  expect(store.read([item.id]).get(item.id)).toEqual({ state: 'delivered', runId: active.runId });
  expect(f.db.prepare('SELECT id FROM events WHERE id=?').get(item.eventId)).toEqual({
    id: item.eventId,
  });
  expect(JSON.stringify(f.ai.getCalls()[0].messages).split(item.content)).toHaveLength(2);
});

it('失败后仅有提醒不重启，答复能补救一次，同因再次失败则随用户下一轮送达', async () => {
  const conversationId = 'failure';
  const path = join(directory, 'workspace.sqlite');
  const interruption = { throwAfterEvents: new Error('Network interruption') };
  const request = (content: string) => ({
    conversation_id: conversationId,
    new_events: [
      { type: 'user_input' as const, content, source: 'user' as const, timestamp: Date.now() },
    ],
    options: { promptKey: 'default' as const, model_id: 'scripted-test-model' },
  });
  const errors: unknown[] = [];
  // 网络中断本身会保留可恢复暂停。沿用恢复测试的故障注入，让两次启动核对产生真正的同因失败。
  async function restartAfterFailure(
    f: Awaited<ReturnType<typeof createDurableFlowHarness>>,
    retry: boolean
  ) {
    await vi.waitFor(async () =>
      expect((await f.flow.getActiveForegroundRun(conversationId)).run?.pause?.settled).toBe(true)
    );
    const runId = (await f.flow.getActiveForegroundRun(conversationId)).run?.run_id;
    if (!runId) throw new Error('Expected paused run');
    await f.flow.pendingExecution(runId);
    f.db
      .prepare("UPDATE agent_run_descriptors SET descriptor_json='invalid-json' WHERE run_id=?")
      .run(runId);
    await close();
    const next = (fixture = await createDurableFlowHarness(path, [
      retry ? interruption : { contentChunks: ['Recovered'] },
    ]));
    expect((await next.flow.getForegroundRunSettlement(conversationId, runId)).run?.status).toBe(
      'failed'
    );
    const runtime = (host = createConversationDelegationRuntime({
      db: next.db,
      flow: next.flow,
      approvals: { readControlPending: () => [] },
      modelAvailable: () => true,
      onError: error => errors.push(error),
    }));
    runtime.start();
    async function enqueue(id: string, source: 'decision_answer' | 'delegation_result') {
      createWorkspaceWriteTransaction(next.db, () =>
        runtime.delivery.enqueueInTransaction({
          id,
          conversationId,
          source,
          timing: 'when_idle',
          content: id,
          summary: { key: 'decision.choice', params: {} },
        })
      )();
      runtime.delivery.poke(conversationId);
      await runtime.refresh();
    }
    return { ...next, delivery: runtime.delivery, enqueue };
  }
  const first = (fixture = await createDurableFlowHarness(path, [interruption]));
  await first.flow.next(request('Initial turn'), () => {});
  const second = await restartAfterFailure(first, true);
  await second.enqueue('Reminder only', 'delegation_result');
  expect(second.delivery.read(['Reminder only']).get('Reminder only')).toEqual({
    state: 'pending',
  });
  expect((await second.flow.getActiveForegroundRun(conversationId)).run).toBeNull();
  await second.enqueue('User chose one', 'decision_answer');
  await vi.waitFor(() =>
    expect(second.delivery.read(['User chose one']).get('User chose one')?.state).toBe('delivered')
  );
  const last = await restartAfterFailure(second, false);
  await last.enqueue('User chose two', 'decision_answer');
  expect(last.delivery.read(['User chose two']).get('User chose two')).toEqual({
    state: 'pending',
  });
  expect(last.db.prepare('SELECT status FROM runs').all()).toEqual([
    { status: 'failed' },
    { status: 'failed' },
  ]);
  const user = await last.flow.nextDetached(request('Please continue'));
  await last.flow.pendingExecution(user.runId);
  expect(last.delivery.read(['User chose two']).get('User chose two')).toEqual({
    state: 'delivered',
    runId: user.runId,
  });
  expect(JSON.stringify(last.ai.getCalls()[0].messages)).toContain('User chose two');
  expect(errors).toEqual([]);
});

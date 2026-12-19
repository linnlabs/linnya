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
afterEach(() => {
  fixture?.close();
  fixture = undefined;
  resetAgentRuntimeSingletonsForTest();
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
  expect(
    f.db
      .prepare(`SELECT role FROM conversation_ui_messages WHERE message_type='context_injection'`)
      .all()
  ).toEqual([{ role: 'system' }]);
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

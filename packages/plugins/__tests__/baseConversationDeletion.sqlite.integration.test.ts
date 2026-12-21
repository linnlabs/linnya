import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import type { SemanticRecordNotification } from '@plugin/backend/semanticRecords';
import { installPluginHostTestRuntime } from 'src/plugin-sdk/backend/testRuntime';
import { SQLiteEventStore } from 'src/app-hosts/linnya/adapters/persistence/event-store';
import { createConversationRouteLifecycle } from 'src/electron-main/routes/orchestration/createConversationRouteLifecycle';
import { changeColumn } from '../base/src/backend/features/columnManagement/manageColumns';
import { taskTable } from './fixtures/baseTaskTable';

async function fixture() {
  const p = await taskTable();
  const storageRoot = await mkdtemp(join(tmpdir(), 'base-deletion-'));
  const eventStore = new SQLiteEventStore(p.db);
  for (const id of ['editor', 'peer']) await eventStore.ensureConversation(id, [], p.projectId);
  const lifecycle = createConversationRouteLifecycle({
    db: p.db,
    eventStore,
    storageRoot,
    artifactsRoot: join(storageRoot, 'artifacts'),
  });
  // 这两个对话没有正在执行的命令或回复。目录、事实、清理任务和记录都走生产入口。
  const cleanup = lifecycle.bindCleanup({
    commands: {
      beginConversationStop() {},
      async stopConversationAndWait() {},
      forgetDeletedConversation() {},
    },
    approvals: { async deleteForConversation() {} },
    commandCardSettlements: { async drainConversation() {}, async deleteForConversation() {} },
    async stopFlowAndWait() {},
  });
  async function claim(id: string, conversation: string, subrun?: string) {
    const row = p.records.read(id);
    assert(row);
    expect(
      await p.cli(
        ['task', 'claim', p.table, id, String(row.revision), id],
        conversation,
        false,
        subrun
      )
    ).toMatchObject({ ok: true });
  }
  return {
    ...p,
    cleanup,
    eventStore,
    claim,
    async close() {
      p.close();
      await rm(storageRoot, { recursive: true, force: true });
    },
  };
}

it('returns only the deleted conversation’s tasks to their original queues for another claimant', async ({
  onTestFinished,
}) => {
  const p = await fixture();
  onTestFinished(p.close);
  const { status, instructions } = p.roles;
  const layout = p.layout();
  const options = layout.columns.find(c => c.columnId === status)?.options;
  assert(options);
  const changed = changeColumn(p.db, p.projectId, {
    kind: 'options',
    containerId: p.table,
    columnId: status,
    expectedLayoutRevision: layout.revision,
    options: [{ name: '优先处理', category: 'todo' }, ...options],
  });
  assert(changed.ok && changed.result.options);
  const first = changed.result.options[0].id;
  const main = p.seed({ [status]: p.todo, [instructions]: '保留说明' });
  const child = p.seed({ [status]: first });
  const other = p.seed({ [status]: p.todo });
  await p.claim(main, 'editor');
  await p.claim(child, 'editor', 'child');
  await p.claim(other, 'peer');
  const held = p.records.read(main);
  const untouched = p.records.read(other);
  expect(await p.cleanup.requestWorkDirectoryClear('editor')).toBe('cleared');
  expect(p.records.read(main)).toEqual(held);
  expect(await p.cleanup.requestDeletion('editor')).toBe(true);
  expect(await p.eventStore.getConversationMetadata('editor')).toBeNull();
  expect(p.records.read(other)).toEqual(untouched);
  expect(p.records.read(main)).toMatchObject({
    claimedByConversationId: null,
    lastActivityAt: null,
    values: { [status]: p.todo, [instructions]: '保留说明' },
  });
  expect(p.records.read(child)?.values[status]).toBe(first);
  await p.claim(main, 'peer');
  await p.claim(child, 'peer');
});

it('restores a trashed task and its container without reviving a deleted claimant', async ({
  onTestFinished,
}) => {
  const p = await fixture();
  onTestFinished(p.close);
  const id = p.seed({ [p.roles.status]: p.todo });
  await p.claim(id, 'editor');
  expect(p.records.write({ kind: 'trash', id, expectedRevision: 3 }).kind).toBe('written');
  p.context.workspaceService.deleteNode(p.table);
  expect(await p.cleanup.requestDeletion('editor')).toBe(true);
  p.context.workspaceService.restoreTrashedNode({
    action: 'restore',
    projectId: p.projectId,
    item: { kind: 'document', id: p.table },
  });
  const trashed = p.records.read(id);
  assert(trashed?.inTrash);
  expect(trashed).toMatchObject({
    claimedByConversationId: null,
    values: { [p.roles.status]: p.todo },
  });
  expect(p.records.write({ kind: 'restore', id, expectedRevision: trashed.revision }).kind).toBe(
    'written'
  );
  await p.claim(id, 'peer');
});

it('waits for the document type to be enabled before returning a task to a replacement queue', async ({
  onTestFinished,
}) => {
  const p = await fixture();
  onTestFinished(p.close);
  const status = p.roles.status;
  const id = p.seed({ [status]: p.todo });
  await p.claim(id, 'editor');
  const layout = p.layout();
  const options = layout.columns.find(c => c.columnId === status)?.options;
  assert(options);
  const changed = changeColumn(p.db, p.projectId, {
    kind: 'options',
    containerId: p.table,
    columnId: status,
    expectedLayoutRevision: layout.revision,
    options: [{ name: '补录', category: 'todo' }, ...options.filter(o => o.id !== p.todo)],
  });
  assert(changed.ok && changed.result.options);
  const held = p.records.read(id);
  installPluginHostTestRuntime({
    installedPluginIds: ['platform', 'base'],
    enabledPluginIds: ['platform'],
  });
  await expect(p.cleanup.requestDeletion('editor')).rejects.toMatchObject({
    failure: { stage: 'complete_cleanup_job' },
  });
  installPluginHostTestRuntime({ enabledPluginIds: ['platform', 'base'] });
  expect(p.records.read(id)).toEqual(held);
  expect(await p.cleanup.retryPending('editor')).toBe('conversation_deleted');
  expect(p.records.read(id)?.values[status]).toBe(changed.result.options[0].id);
  await p.claim(id, 'peer');
});

it('keeps ownership on deletion failure and retries the entire release after a write rollback', async ({
  onTestFinished,
}) => {
  const p = await fixture();
  onTestFinished(p.close);
  const ids = [p.seed({ [p.roles.status]: p.todo }), p.seed({ [p.roles.status]: p.todo })];
  for (const id of ids) await p.claim(id, 'editor');
  const rows = () => ids.map(id => p.records.read(id));
  const held = rows();
  const events: SemanticRecordNotification[] = [];
  const stop = p.records.subscribe(p.table, event => events.push(event));
  p.db.exec(`CREATE TEMP TRIGGER fail_facts BEFORE DELETE ON conversations
    BEGIN SELECT RAISE(ABORT, 'facts failed'); END`);
  await expect(p.cleanup.requestDeletion('editor')).rejects.toMatchObject({
    failure: { stage: 'delete_conversation_facts' },
  });
  expect(rows()).toEqual(held);
  // 在最后一条收回时才失败，验证前面已改过的行和清理任务也一同回滚。
  p.db.exec(`DROP TRIGGER fail_facts;
    CREATE TEMP TRIGGER fail_release AFTER UPDATE ON semantic_record_activity WHEN NEW.claimed_by IS NULL
    AND NOT EXISTS (SELECT 1 FROM semantic_record_activity WHERE claimed_by='editor')
    BEGIN SELECT RAISE(ABORT, 'release failed'); END`);
  await expect(p.cleanup.retryPending('editor')).rejects.toMatchObject({
    failure: { stage: 'complete_cleanup_job' },
  });
  expect(await p.eventStore.getConversationMetadata('editor')).toBeNull();
  expect(rows()).toEqual(held);
  expect(events).toEqual([]);
  p.db.exec('DROP TRIGGER fail_release');
  expect(await p.cleanup.recoverPending()).toMatchObject({ completedCount: 1, failures: [] });
  stop();
  expect(events).toMatchObject([
    { containers: [{ containerId: p.table, rowIds: expect.arrayContaining(ids) }] },
  ]);
  for (const id of ids) await p.claim(id, 'peer');
});

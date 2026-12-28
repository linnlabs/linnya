import Database from 'better-sqlite3';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as contract from '@app/schemas/custom-agent-requests';
import type { CustomAgentChangeActor, CustomAgentDefinition } from '@app/schemas/custom-agents';
import { createSqliteCustomAgents, getCustomAgentsSchemaProviders, type CustomAgents } from 'src/domains/custom-agents';
import { withCustomAgentChangePublishing } from '../../../application/user-customizations/functions/withCustomAgentChangePublishing';
import { createBackendRendererRequestRegistry } from '..';
import { registerCustomAgentRequests } from '../orchestration/registerCustomAgentRequests';

const databases: Database.Database[] = [];
afterEach(() => {
  for (const db of databases.splice(0)) db.close();
});

function definition(overrides: Partial<CustomAgentDefinition> = {}): CustomAgentDefinition {
  return {
    name: 'Researcher',
    description: '研究一个问题',
    systemPrompt: '请认真研究并给出依据。',
    icon: { kind: 'builtin', id: 'briefcase' },
    color: { background: 'blue', tone: 'soft', glyph: null },
    skills: { mode: 'all' },
    model: { kind: 'inherit' },
    permissionCap: 'inherit',
    invocable: true,
    canDelegate: false,
    projectIds: ['p1'],
    ...overrides,
  };
}

function setup(options: { readonly publish?: () => void } = {}) {
  const db = new Database(':memory:');
  databases.push(db);
  db.exec('CREATE TABLE projects (id TEXT PRIMARY KEY, name TEXT NOT NULL)');
  for (const statement of getCustomAgentsSchemaProviders().flatMap(provider => provider.getSchema())) {
    db.exec(statement);
  }
  db.prepare('INSERT INTO projects (id, name) VALUES (?, ?)').run('p1', 'Project One');
  let time = 1_000;
  let sequence = 0;
  const raw = createSqliteCustomAgents(db, {
    reservedNames: () => ['Linnya Agent'],
    now: () => time,
    newId: () => `agent-${++sequence}`,
  });
  const service: CustomAgents = options.publish
    ? withCustomAgentChangePublishing(raw, options.publish)
    : raw;
  const registry = createBackendRendererRequestRegistry();
  registerCustomAgentRequests(service, registry);
  return {
    db,
    service,
    registry,
    setTime(value: number) { time = value; },
  };
}

async function invoke<T>(
  registry: ReturnType<typeof createBackendRendererRequestRegistry>,
  channel: string,
  schema: { parse(value: unknown): T },
  request: unknown = {},
): Promise<T> {
  return schema.parse(await registry.invoke(channel, [request]));
}

const agentActor = (runId: string, conversationId = 'conv-1'): CustomAgentChangeActor => ({
  kind: 'agent', agentId: null, conversationId, runId,
});

describe('custom-agents request handlers', () => {
  it('covers list, get, create, update, versions, restore, delete and failures through contract schemas', async () => {
    const { registry, service, setTime } = setup();
    expect(await invoke(registry, contract.CUSTOM_AGENTS_LIST_CHANNEL, contract.CustomAgentListResultSchema))
      .toEqual({ agents: [] });

    const created = await invoke(registry, contract.CUSTOM_AGENTS_CREATE_CHANNEL, contract.CustomAgentMutationResultSchema, {
      definition: definition(),
    });
    expect(created).toMatchObject({ status: 'ok', agent: { version: 1, definition: { name: 'Researcher' } } });
    if (created.status !== 'ok') throw new Error('create should succeed');
    const id = created.agent.id;

    const list = await invoke(registry, contract.CUSTOM_AGENTS_LIST_CHANNEL, contract.CustomAgentListResultSchema);
    expect(list.agents).toEqual([{
      id,
      version: 1,
      name: 'Researcher',
      description: '研究一个问题',
      icon: { kind: 'builtin', id: 'briefcase' },
      color: { background: 'blue', tone: 'soft', glyph: null },
      project_ids: ['p1'],
      model: { kind: 'inherit' },
      permission_cap: 'inherit',
      updated_at: 1_000,
      invocable: true,
      can_delegate: false,
    }]);
    expect(JSON.stringify(list)).not.toContain('请认真研究');

    const detail = await invoke(registry, contract.CUSTOM_AGENTS_GET_CHANNEL, contract.CustomAgentGetResultSchema, { id });
    expect(detail).toMatchObject({
      status: 'ok',
      agent: {
        id,
        created_by: { kind: 'user' },
        created_at: 1_000,
        updated_by: { kind: 'user' },
        updated_at: 1_000,
        deleted_at: null,
      },
    });

    setTime(2_000);
    const updated = await invoke(registry, contract.CUSTOM_AGENTS_UPDATE_CHANNEL, contract.CustomAgentMutationResultSchema, {
      id,
      expected_version: 1,
      definition: definition({ description: '改过的说明' }),
    });
    expect(updated).toMatchObject({ status: 'ok', agent: { version: 2, updatedAt: 2_000 } });

    const unchanged = await invoke(registry, contract.CUSTOM_AGENTS_UPDATE_CHANNEL, contract.CustomAgentMutationResultSchema, {
      id,
      expected_version: 2,
      definition: definition({ description: '改过的说明' }),
    });
    expect(unchanged).toMatchObject({ status: 'ok', agent: { version: 2, updatedAt: 2_000 } });

    const versions = await invoke(registry, contract.CUSTOM_AGENTS_VERSIONS_CHANNEL, contract.CustomAgentVersionsResultSchema, { id });
    expect(versions).toEqual({
      status: 'ok',
      versions: [
        { version: 2, created_at: 2_000, changed_by: { kind: 'user' }, restored: false },
        { version: 1, created_at: 1_000, changed_by: { kind: 'user' }, restored: false },
      ],
    });

    const version1 = await invoke(registry, contract.CUSTOM_AGENTS_VERSION_CHANNEL, contract.CustomAgentVersionResultSchema, {
      id, version: 1,
    });
    expect(version1).toMatchObject({ status: 'ok', version: { agentId: id, version: 1, definition: definition() } });

    setTime(3_000);
    const restored = await invoke(registry, contract.CUSTOM_AGENTS_RESTORE_VERSION_CHANNEL, contract.CustomAgentMutationResultSchema, {
      id, version: 1, expected_version: 2,
    });
    expect(restored).toMatchObject({ status: 'ok', agent: { version: 3, definition: definition() } });
    const versionsAfter = await invoke(registry, contract.CUSTOM_AGENTS_VERSIONS_CHANNEL, contract.CustomAgentVersionsResultSchema, { id });
    expect(versionsAfter).toMatchObject({
      status: 'ok',
      versions: [
        { version: 3, created_at: 3_000, restored: true },
        { version: 2, created_at: 2_000, restored: false },
        { version: 1, created_at: 1_000, restored: false },
      ],
    });

    expect(await invoke(registry, contract.CUSTOM_AGENTS_UPDATE_CHANNEL, contract.CustomAgentMutationResultSchema, {
      id, expected_version: 1, definition: definition({ description: 'stale' }),
    })).toEqual({ status: 'failed', code: 'version_conflict', currentVersion: 3 });
    expect(await invoke(registry, contract.CUSTOM_AGENTS_CREATE_CHANNEL, contract.CustomAgentMutationResultSchema, {
      definition: definition({ name: 'researcher' }),
    })).toMatchObject({ status: 'failed', code: 'name_conflict', name: 'researcher' });
    expect(await invoke(registry, contract.CUSTOM_AGENTS_CREATE_CHANNEL, contract.CustomAgentMutationResultSchema, {
      definition: definition({ name: 'Missing Project', projectIds: ['nope'] }),
    })).toEqual({ status: 'failed', code: 'project_not_found', projectIds: ['nope'] });
    expect(await invoke(registry, contract.CUSTOM_AGENTS_GET_CHANNEL, contract.CustomAgentGetResultSchema, { id: 'missing' }))
      .toEqual({ status: 'not_found' });
    expect(await invoke(registry, contract.CUSTOM_AGENTS_VERSIONS_CHANNEL, contract.CustomAgentVersionsResultSchema, { id: 'missing' }))
      .toEqual({ status: 'not_found' });
    expect(await invoke(registry, contract.CUSTOM_AGENTS_VERSION_CHANNEL, contract.CustomAgentVersionResultSchema, {
      id, version: 99,
    })).toEqual({ status: 'not_found' });

    setTime(4_000);
    const deleted = await invoke(registry, contract.CUSTOM_AGENTS_DELETE_CHANNEL, contract.CustomAgentMutationResultSchema, { id });
    expect(deleted).toMatchObject({ status: 'ok', agent: { deletedAt: 4_000 } });
    expect(await invoke(registry, contract.CUSTOM_AGENTS_GET_CHANNEL, contract.CustomAgentGetResultSchema, { id }))
      .toMatchObject({ status: 'deleted', agent: { deleted_at: 4_000 } });
    expect(await invoke(registry, contract.CUSTOM_AGENTS_DELETE_CHANNEL, contract.CustomAgentMutationResultSchema, { id }))
      .toEqual({ status: 'failed', code: 'deleted', deletedAt: 4_000 });
    expect(await invoke(registry, contract.CUSTOM_AGENTS_LIST_CHANNEL, contract.CustomAgentListResultSchema))
      .toEqual({ agents: [] });
    const deletedList = await invoke(registry, contract.CUSTOM_AGENTS_LIST_DELETED_CHANNEL, contract.CustomAgentListDeletedResultSchema);
    expect(deletedList.agents).toMatchObject([{ id, deleted_at: 4_000 }]);

    const other = await invoke(registry, contract.CUSTOM_AGENTS_CREATE_CHANNEL, contract.CustomAgentMutationResultSchema, {
      definition: definition({ name: 'Researcher' }),
    });
    if (other.status !== 'ok') throw new Error('second create should succeed');
    expect(await invoke(registry, contract.CUSTOM_AGENTS_RESTORE_DELETED_CHANNEL, contract.CustomAgentMutationResultSchema, { id }))
      .toEqual({ status: 'failed', code: 'name_conflict', name: 'Researcher' });
    const renamed = await invoke(registry, contract.CUSTOM_AGENTS_RESTORE_DELETED_CHANNEL, contract.CustomAgentMutationResultSchema, {
      id, name: 'Researcher Restored',
    });
    expect(renamed).toMatchObject({ status: 'ok', agent: { version: 4, definition: { name: 'Researcher Restored' }, deletedAt: null } });

    setTime(10_000);
    await invoke(registry, contract.CUSTOM_AGENTS_DELETE_CHANNEL, contract.CustomAgentMutationResultSchema, { id });
    setTime(10_000 + 31 * 24 * 60 * 60 * 1000);
    const purged = service.purgeExpired(10_000 + 31 * 24 * 60 * 60 * 1000);
    expect(purged).toContain(id);
    expect(await invoke(registry, contract.CUSTOM_AGENTS_GET_CHANNEL, contract.CustomAgentGetResultSchema, { id }))
      .toMatchObject({ status: 'purged', agent: { id, name: 'Researcher Restored', deleted_at: 10_000 } });
    expect(await invoke(registry, contract.CUSTOM_AGENTS_VERSIONS_CHANNEL, contract.CustomAgentVersionsResultSchema, { id }))
      .toMatchObject({ status: 'purged', agent: { id, name: 'Researcher Restored' } });
    expect(await invoke(registry, contract.CUSTOM_AGENTS_VERSION_CHANNEL, contract.CustomAgentVersionResultSchema, {
      id, version: 1,
    })).toMatchObject({ status: 'purged', agent: { id } });
    expect(await invoke(registry, contract.CUSTOM_AGENTS_RESTORE_DELETED_CHANNEL, contract.CustomAgentMutationResultSchema, { id }))
      .toEqual({ status: 'failed', code: 'purged' });
  });

  it('synthesizes conversation run changes, reports can_undo and undoes create/update without overwriting later edits', async () => {
    const { registry, service } = setup();
    const run1 = agentActor('run-1');
    const run2 = agentActor('run-2');
    const user: CustomAgentChangeActor = { kind: 'user' };

    const createdThenEdited = service.create({ definition: definition({ name: 'Created In Run' }), changedBy: run1 });
    if (createdThenEdited.status !== 'ok') throw new Error('create failed');
    const edited = service.update({
      id: createdThenEdited.agent.id,
      expectedVersion: 1,
      definition: definition({ name: 'Created In Run', description: '先建后改' }),
      changedBy: run1,
    });
    if (edited.status !== 'ok') throw new Error('update failed');

    const updatedOnly = service.create({ definition: definition({ name: 'Updated In Run' }), changedBy: user });
    if (updatedOnly.status !== 'ok') throw new Error('create failed');
    service.update({
      id: updatedOnly.agent.id,
      expectedVersion: 1,
      definition: definition({ name: 'Updated In Run', description: '只改说明' }),
      changedBy: run1,
    });

    const reverted = service.create({ definition: definition({ name: 'Reverted In Run' }), changedBy: user });
    if (reverted.status !== 'ok') throw new Error('create failed');
    service.update({
      id: reverted.agent.id,
      expectedVersion: 1,
      definition: definition({ name: 'Reverted In Run', description: '临时改' }),
      changedBy: run2,
    });
    service.update({
      id: reverted.agent.id,
      expectedVersion: 2,
      definition: definition({ name: 'Reverted In Run' }),
      changedBy: run2,
    });

    const laterEdited = service.create({ definition: definition({ name: 'Later Edited' }), changedBy: user });
    if (laterEdited.status !== 'ok') throw new Error('create failed');
    service.update({
      id: laterEdited.agent.id,
      expectedVersion: 1,
      definition: definition({ name: 'Later Edited', description: '运行改过' }),
      changedBy: run1,
    });
    service.update({
      id: laterEdited.agent.id,
      expectedVersion: 2,
      definition: definition({ name: 'Later Edited', description: '运行改过', color: { background: 'rose', tone: 'soft', glyph: null } }),
      changedBy: user,
    });

    const request = { conversation_id: 'conv-1', root_run_ids: ['run-1', 'run-2'] };
    const listed = await invoke(registry, contract.CONVERSATION_RUN_CUSTOM_AGENTS_CHANNEL,
      contract.ConversationRunCustomAgentsResultSchema, request);
    expect(listed.agents.map(agent => ({
      id: agent.agent_id, action: agent.action, fields: agent.changed_fields,
      deleted: agent.deleted, canUndo: agent.can_undo,
    }))).toEqual([
      { id: createdThenEdited.agent.id, action: 'created', fields: [], deleted: false, canUndo: true },
      { id: updatedOnly.agent.id, action: 'updated', fields: ['description'], deleted: false, canUndo: true },
      { id: laterEdited.agent.id, action: 'updated', fields: ['description'], deleted: false, canUndo: false },
    ]);

    expect(await invoke(registry, contract.CONVERSATION_RUN_CUSTOM_AGENTS_UNDO_CHANNEL,
      contract.ConversationRunCustomAgentsUndoResultSchema, {
        ...request, agent_id: laterEdited.agent.id,
      })).toEqual({ status: 'failed', code: 'changed_later' });
    expect(service.read(laterEdited.agent.id)).toMatchObject({ status: 'ok', agent: { version: 3, definition: { color: { background: 'rose', tone: 'soft', glyph: null } } } });

    const undoneCreate = await invoke(registry, contract.CONVERSATION_RUN_CUSTOM_AGENTS_UNDO_CHANNEL,
      contract.ConversationRunCustomAgentsUndoResultSchema, {
        ...request, agent_id: createdThenEdited.agent.id,
      });
    expect(undoneCreate).toMatchObject({ status: 'ok', agent: { deletedAt: expect.any(Number) } });
    expect(service.read(createdThenEdited.agent.id)).toMatchObject({ status: 'deleted' });

    const undoneUpdate = await invoke(registry, contract.CONVERSATION_RUN_CUSTOM_AGENTS_UNDO_CHANNEL,
      contract.ConversationRunCustomAgentsUndoResultSchema, {
        ...request, agent_id: updatedOnly.agent.id,
      });
    expect(undoneUpdate).toMatchObject({
      status: 'ok',
      agent: { version: 3, definition: { name: 'Updated In Run', description: '研究一个问题' } },
    });
    // 撤销后又被改过，这一轮的修改仍然算已撤销；没撤销过的不受影响。
    service.update({
      id: updatedOnly.agent.id, expectedVersion: 3,
      definition: definition({ name: 'Updated In Run', description: '用户自己又改了' }), changedBy: user,
    });
    const afterUndo = await invoke(registry, contract.CONVERSATION_RUN_CUSTOM_AGENTS_CHANNEL,
      contract.ConversationRunCustomAgentsResultSchema, request);
    expect(afterUndo.agents.map(agent => ({
      id: agent.agent_id, deleted: agent.deleted, canUndo: agent.can_undo, undone: agent.undone,
    }))).toEqual([
      { id: createdThenEdited.agent.id, deleted: true, canUndo: false, undone: false },
      { id: updatedOnly.agent.id, deleted: false, canUndo: false, undone: true },
      { id: laterEdited.agent.id, deleted: false, canUndo: false, undone: false },
    ]);
    expect(await service.readVersion(updatedOnly.agent.id, 3)).toMatchObject({
      status: 'ok', version: { restoredFrom: 1, changedBy: { kind: 'user' } },
    });
    expect(await invoke(registry, contract.CONVERSATION_RUN_CUSTOM_AGENTS_UNDO_CHANNEL,
      contract.ConversationRunCustomAgentsUndoResultSchema, {
        ...request, agent_id: 'missing-agent',
      })).toEqual({ status: 'failed', code: 'not_found' });
  });

  it('publishes only actual UI changes and never on no-op update', async () => {
    const publish = vi.fn();
    const { registry } = setup({ publish });
    const created = await invoke(registry, contract.CUSTOM_AGENTS_CREATE_CHANNEL, contract.CustomAgentMutationResultSchema, {
      definition: definition(),
    });
    if (created.status !== 'ok') throw new Error('create failed');
    expect(publish).toHaveBeenCalledTimes(1);
    await invoke(registry, contract.CUSTOM_AGENTS_UPDATE_CHANNEL, contract.CustomAgentMutationResultSchema, {
      id: created.agent.id, expected_version: 1, definition: definition(),
    });
    expect(publish).toHaveBeenCalledTimes(1);
    await invoke(registry, contract.CUSTOM_AGENTS_UPDATE_CHANNEL, contract.CustomAgentMutationResultSchema, {
      id: created.agent.id, expected_version: 1, definition: definition({ description: 'changed' }),
    });
    expect(publish).toHaveBeenCalledTimes(2);
    await invoke(registry, contract.CUSTOM_AGENTS_DELETE_CHANNEL, contract.CustomAgentMutationResultSchema, {
      id: created.agent.id,
    });
    expect(publish).toHaveBeenCalledTimes(3);
    await invoke(registry, contract.CUSTOM_AGENTS_RESTORE_DELETED_CHANNEL, contract.CustomAgentMutationResultSchema, {
      id: created.agent.id,
    });
    expect(publish).toHaveBeenCalledTimes(4);
  });
});

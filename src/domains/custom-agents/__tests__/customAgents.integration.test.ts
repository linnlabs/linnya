import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import {
  CustomAgentSchema,
  CustomAgentVersionSchema,
  type CustomAgentChangeActor,
} from '@app/schemas/custom-agents';
import { definition, ok, setupCustomAgents } from './customAgentsFixture';

const databases: Database.Database[] = [];
afterEach(() => {
  for (const db of databases.splice(0)) db.close();
});

function setup(options?: Parameters<typeof setupCustomAgents>[0]) {
  const fixture = setupCustomAgents(options);
  databases.push(fixture.db);
  return fixture;
}

const userActor: CustomAgentChangeActor = { kind: 'user' };

describe('自定义 Agent 保存与版本', () => {
  it('建、改、恢复历史版本，恢复记下来源与执行者', () => {
    const { service, setTime } = setup();
    const created = ok(service.create({ definition: definition({ projectIds: ['p1'] }), changedBy: userActor }));
    expect(created.version).toBe(1);
    expect(CustomAgentSchema.parse(created)).toEqual(created);

    setTime(2_000);
    const changed = ok(service.update({
      id: created.id,
      expectedVersion: 1,
      definition: definition({ description: '改过的说明', systemPrompt: '第二版提示词', projectIds: ['p1'] }),
      changedBy: { kind: 'agent', agentId: null, conversationId: 'conv-1', runId: 'run-1' },
    }));
    expect(changed.version).toBe(2);
    expect(changed.updatedAt).toBe(2_000);

    setTime(3_000);
    const restored = ok(service.restoreVersion({
      id: created.id,
      version: 1,
      expectedVersion: 2,
      changedBy: { kind: 'external', name: null },
    }));
    expect(restored.version).toBe(3);
    expect(restored.definition).toEqual(created.definition);

    const version3 = service.readVersion(created.id, 3);
    if (version3.status !== 'ok') throw new Error('第三版应可读');
    expect(version3.version.restoredFrom).toBe(1);
    expect(version3.version.changedBy).toEqual({ kind: 'external', name: null });
    expect(CustomAgentVersionSchema.parse(version3.version)).toEqual(version3.version);

    const version2 = service.readVersion(created.id, 2);
    if (version2.status !== 'ok') throw new Error('第二版应可读');
    expect(version2.version.restoredFrom).toBeNull();
    expect(version2.version.changedBy).toEqual({
      kind: 'agent', agentId: null, conversationId: 'conv-1', runId: 'run-1',
    });
  });

  it('名称按 NFKC 和小写全局唯一；内置名字也不能占用', () => {
    const { service } = setup({ reserved: ['Review'] });
    ok(service.create({ definition: definition({ name: 'Alpha' }), changedBy: userActor }));
    expect(service.create({ definition: definition({ name: ' alpha ' }), changedBy: userActor }))
      .toMatchObject({ status: 'failed', code: 'name_conflict' });
    expect(service.create({ definition: definition({ name: 'ＡＬＰＨＡ' }), changedBy: userActor }))
      .toMatchObject({ status: 'failed', code: 'name_conflict' });
    expect(service.create({ definition: definition({ name: 'ｒｅｖｉｅｗ' }), changedBy: userActor }))
      .toMatchObject({ status: 'failed', code: 'name_conflict' });
  });

  it('版本冲突返回当前版本且不覆盖，相同内容不产生新版本', () => {
    const { service, setTime } = setup();
    const created = ok(service.create({ definition: definition(), changedBy: userActor }));
    setTime(2_000);
    const stale = service.update({
      id: created.id,
      expectedVersion: 7,
      definition: definition({ description: '不该写入' }),
      changedBy: userActor,
    });
    expect(stale).toMatchObject({ status: 'failed', code: 'version_conflict', currentVersion: 1 });
    const current = service.read(created.id);
    if (current.status !== 'ok') throw new Error('应可读');
    expect(current.agent.definition.description).toBe('研究一个问题');

    const same = ok(service.update({
      id: created.id,
      expectedVersion: 1,
      definition: definition(),
      changedBy: userActor,
    }));
    expect(same.version).toBe(1);
    expect(same.updatedAt).toBe(1_000);
    expect(service.readVersion(created.id, 2)).toEqual({ status: 'not_found' });
  });

  it('软删除后名字立即释放，仍可按 ID 和版本读定义；恢复时可改名', () => {
    const { service, setTime } = setup();
    const created = ok(service.create({ definition: definition({ name: 'Writer' }), changedBy: userActor }));
    setTime(2_000);
    const deleted = ok(service.delete({ id: created.id }));
    expect(deleted.deletedAt).toBe(2_000);

    const readDeleted = service.read(created.id);
    if (readDeleted.status !== 'deleted') throw new Error('应能读到已删除 Agent');
    expect(readDeleted.agent.definition).toEqual(created.definition);
    const readVersion = service.readVersion(created.id, 1);
    if (readVersion.status !== 'ok') throw new Error('删除后版本仍应可读');
    expect(readVersion.version.definition).toEqual(created.definition);
    expect(service.update({
      id: created.id,
      expectedVersion: 1,
      definition: definition({ name: 'Writer', description: '改不了' }),
      changedBy: userActor,
    })).toMatchObject({ status: 'failed', code: 'deleted' });

    setTime(3_000);
    ok(service.create({ definition: definition({ name: 'writer', description: '别人用了这个名字' }), changedBy: userActor }));
    expect(service.restoreDeleted({ id: created.id, changedBy: userActor }))
      .toMatchObject({ status: 'failed', code: 'name_conflict' });
    const renamed = ok(service.restoreDeleted({ id: created.id, name: 'Writer Two', changedBy: userActor }));
    expect(renamed.deletedAt).toBeNull();
    expect(renamed.definition.name).toBe('Writer Two');
    expect(renamed.version).toBe(2);

    const other = ok(service.create({ definition: definition({ name: 'Other' }), changedBy: userActor }));
    setTime(4_000);
    ok(service.delete({ id: other.id }));
    const restored = ok(service.restoreDeleted({ id: other.id, changedBy: userActor }));
    expect(restored.version).toBe(1);
    expect(restored.deletedAt).toBeNull();
  });

  it('恢复历史版本时名字被占用返回重名错误，当前定义保持不变', () => {
    const { service, setTime } = setup();
    const first = ok(service.create({ definition: definition({ name: 'Old Name' }), changedBy: userActor }));
    setTime(2_000);
    ok(service.update({
      id: first.id,
      expectedVersion: 1,
      definition: definition({ name: 'New Name' }),
      changedBy: userActor,
    }));
    ok(service.create({ definition: definition({ name: 'old name' }), changedBy: userActor }));
    expect(service.restoreVersion({
      id: first.id,
      version: 1,
      expectedVersion: 2,
      changedBy: userActor,
    })).toMatchObject({ status: 'failed', code: 'name_conflict' });
    const current = service.read(first.id);
    if (current.status !== 'ok') throw new Error('应可读');
    expect(current.agent.version).toBe(2);
    expect(current.agent.definition.name).toBe('New Name');
  });

  it('损坏的定义 JSON 显式失败，不当作不存在或空定义', () => {
    const { service, db } = setup();
    const first = ok(service.create({ definition: definition({ name: 'First' }), changedBy: userActor }));
    const second = ok(service.create({ definition: definition({ name: 'Second' }), changedBy: userActor }));
    db.prepare('UPDATE custom_agents SET definition_json = ? WHERE id = ?').run('{"name":', first.id);
    expect(() => service.read(first.id)).toThrow();
    expect(() => service.list({ scope: 'unrestricted' })).toThrow();
    db.prepare('UPDATE custom_agent_versions SET definition_json = ? WHERE agent_id = ? AND version = 1')
      .run(JSON.stringify({ name: '缺少其余字段' }), second.id);
    expect(() => service.readVersion(second.id, 1)).toThrow();
  });

  it('标了不存在的项目时返回缺哪些，不留下半成品，也不改动已有内容', () => {
    const { service, db } = setup();
    const missing = { status: 'failed', code: 'project_not_found', projectIds: ['missing-project'] };
    expect(service.create({
      definition: definition({ projectIds: ['p1', 'missing-project'] }),
      changedBy: userActor,
    })).toEqual(missing);
    expect(db.prepare('SELECT COUNT(*) AS count FROM custom_agents').get()).toEqual({ count: 0 });
    expect(db.prepare('SELECT COUNT(*) AS count FROM custom_agent_versions').get()).toEqual({ count: 0 });

    const created = ok(service.create({ definition: definition({ projectIds: ['p1'] }), changedBy: userActor }));
    expect(service.update({
      id: created.id,
      expectedVersion: 1,
      definition: definition({ description: '改过', projectIds: ['missing-project'] }),
      changedBy: userActor,
    })).toEqual(missing);
    expect(service.read(created.id)).toMatchObject({ status: 'ok', agent: { version: 1, definition: { projectIds: ['p1'] } } });
  });
});

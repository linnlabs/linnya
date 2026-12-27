import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import {
  CUSTOM_AGENT_RESTORE_WINDOW_MS,
  type CustomAgentChangeActor,
  type CustomAgentIcon,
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

const user: CustomAgentChangeActor = { kind: 'user' };

describe('自定义 Agent 项目标签与过滤', () => {
  it('删除项目只去掉标签且不产生新版本，读当前以关联表为准', () => {
    const { service, db, setTime } = setup();
    const created = ok(service.create({
      definition: definition({ projectIds: ['p1', 'p2', 'p3'] }),
      changedBy: user,
    }));
    db.prepare('DELETE FROM projects WHERE id = ?').run('p2');
    const current = service.read(created.id);
    if (current.status !== 'ok') throw new Error('应可读');
    expect(current.agent.version).toBe(1);
    expect(current.agent.definition.projectIds).toEqual(['p1', 'p3']);
    expect(db.prepare('SELECT COUNT(*) AS count FROM custom_agent_versions').get()).toEqual({ count: 1 });

    setTime(5_000);
    const same = ok(service.update({
      id: created.id,
      expectedVersion: 1,
      definition: definition({ projectIds: ['p1', 'p3'] }),
      changedBy: user,
    }));
    expect(same.version).toBe(1);
    expect(same.updatedAt).toBe(1_000);
  });

  it('按全部和项目三种过滤读取，并按最近修改倒序列出', () => {
    const { service, setTime } = setup();
    setTime(1_000);
    const a = ok(service.create({ definition: definition({ name: 'A', projectIds: ['p1'] }), changedBy: user }));
    setTime(2_000);
    const b = ok(service.create({ definition: definition({ name: 'B', projectIds: ['p1', 'p2'] }), changedBy: user }));
    setTime(3_000);
    const c = ok(service.create({ definition: definition({ name: 'C', projectIds: [] }), changedBy: user }));
    setTime(4_000);
    const d = ok(service.create({ definition: definition({ name: 'D', projectIds: ['p2'] }), changedBy: user }));
    expect(c.version).toBe(1);
    expect(d.version).toBe(1);

    expect(service.list({ scope: 'all' }).map(agent => agent.id)).toEqual([d.id, c.id, b.id, a.id]);
    expect(service.list({ scope: 'this_project', projectId: 'p1' }).map(agent => agent.id)).toEqual([b.id, a.id]);
    expect(service.list({ scope: 'unrestricted' }).map(agent => agent.id)).toEqual([c.id]);
    expect(service.list({ scope: 'other_projects', projectId: 'p1' }).map(agent => agent.id)).toEqual([d.id]);

    setTime(5_000);
    ok(service.update({
      id: a.id,
      expectedVersion: 1,
      definition: definition({ name: 'A', projectIds: ['p1'], description: '最近改过' }),
      changedBy: user,
    }));
    expect(service.list({ scope: 'this_project', projectId: 'p1' }).map(agent => agent.id)).toEqual([a.id, b.id]);
  });

  it('恢复历史版本时去掉已不存在的项目', () => {
    const { service, db, setTime } = setup();
    const created = ok(service.create({
      definition: definition({ projectIds: ['p1', 'p2'] }),
      changedBy: user,
    }));
    setTime(2_000);
    ok(service.update({
      id: created.id,
      expectedVersion: 1,
      definition: definition({ description: '第二版', projectIds: ['p1'] }),
      changedBy: user,
    }));
    db.prepare('DELETE FROM projects WHERE id = ?').run('p2');
    setTime(3_000);
    const restored = ok(service.restoreVersion({
      id: created.id,
      version: 1,
      expectedVersion: 2,
      changedBy: user,
    }));
    expect(restored.version).toBe(3);
    expect(restored.definition.projectIds).toEqual(['p1']);
    expect(restored.definition.description).toBe('研究一个问题');
  });
});

describe('自定义 Agent 删除窗口与清理', () => {
  it('30 天内可恢复；超过 30 天恢复返回过期；清理后保留身份并清掉提示词与历史', () => {
    const { service, db, setTime } = setup();
    const icon: CustomAgentIcon = { kind: 'builtin', id: 'briefcase' };
    const created = ok(service.create({
      definition: definition({
        name: 'Ghost',
        systemPrompt: 'SECRET-SYSTEM-PROMPT',
        icon,
        color: { background: 'violet', tone: 'soft', glyph: null },
        projectIds: ['p1'],
      }),
      changedBy: user,
    }));
    setTime(10_000);
    ok(service.delete({ id: created.id }));

    const boundary = 10_000 + CUSTOM_AGENT_RESTORE_WINDOW_MS;
    setTime(boundary);
    expect(service.list({ scope: 'all' })).toEqual([]);
    expect(service.listRecentlyDeleted().map(agent => agent.id)).toEqual([created.id]);
    expect(service.purgeExpired(boundary)).toEqual([]);
    expect(ok(service.restoreDeleted({ id: created.id, changedBy: user })).deletedAt).toBeNull();

    ok(service.delete({ id: created.id }));
    const expiredAt = boundary + CUSTOM_AGENT_RESTORE_WINDOW_MS + 1;
    setTime(expiredAt);
    expect(service.listRecentlyDeleted()).toEqual([]);
    expect(service.restoreDeleted({ id: created.id, changedBy: user }))
      .toMatchObject({ status: 'failed', code: 'restore_expired' });
    expect(service.purgeExpired(boundary + CUSTOM_AGENT_RESTORE_WINDOW_MS)).toEqual([]);
    expect(service.purgeExpired(expiredAt)).toEqual([created.id]);
    expect(service.purgeExpired(expiredAt + 100_000)).toEqual([]);

    const purged = service.read(created.id);
    expect(purged).toEqual({
      status: 'purged',
      agent: { id: created.id, name: 'Ghost', icon, color: { background: 'violet', tone: 'soft', glyph: null }, deletedAt: boundary },
    });
    expect(service.readVersion(created.id, 1)).toEqual({ status: 'purged', agent: {
      id: created.id, name: 'Ghost', icon, color: { background: 'violet', tone: 'soft', glyph: null }, deletedAt: boundary,
    } });
    expect(service.update({
      id: created.id,
      expectedVersion: 1,
      definition: definition({ name: 'Ghost' }),
      changedBy: user,
    })).toMatchObject({ status: 'failed', code: 'purged' });
    expect(db.prepare('SELECT definition_json FROM custom_agents WHERE id = ?').get(created.id))
      .toEqual({ definition_json: null });
    expect(db.prepare('SELECT COUNT(*) AS count FROM custom_agent_versions').get()).toEqual({ count: 0 });
    expect(db.prepare('SELECT COUNT(*) AS count FROM custom_agent_projects').get()).toEqual({ count: 0 });
  });

  it('找不到 Agent 与未删除时恢复都返回明确结果', () => {
    const { service } = setup();
    expect(service.read('missing')).toEqual({ status: 'not_found' });
    expect(service.readVersion('missing', 1)).toEqual({ status: 'not_found' });
    expect(service.delete({ id: 'missing' })).toMatchObject({ status: 'failed', code: 'not_found' });
    const created = ok(service.create({ definition: definition(), changedBy: user }));
    expect(service.readVersion(created.id, 9)).toEqual({ status: 'not_found' });
    expect(service.restoreDeleted({ id: created.id, changedBy: user }))
      .toMatchObject({ status: 'failed', code: 'not_deleted' });
    expect(service.restoreDeleted({ id: 'missing', changedBy: user }))
      .toMatchObject({ status: 'failed', code: 'not_found' });
  });
});

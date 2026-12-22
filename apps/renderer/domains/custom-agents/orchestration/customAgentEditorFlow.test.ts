import { describe, expect, it, vi } from 'vitest';
import type { CustomAgent, CustomAgentDefinition } from '@app/schemas/custom-agents';
import type { CustomAgentDetail } from '@app/schemas/custom-agent-requests';
import {
  resolveCustomAgentVersionConflict,
  saveCustomAgentDefinition,
  type CustomAgentEditorClientPort,
} from './customAgentEditorFlow';

const baseDefinition: CustomAgentDefinition = {
  name: '审稿',
  description: '逐段检查文稿问题',
  systemPrompt: '你是严格的编辑。',
  icon: { kind: 'text', text: '审' },
  color: 'rose',
  skills: { mode: 'all' },
  model: { kind: 'inherit' },
  permissionCap: 'inherit',
  invocable: true,
  canDelegate: false,
  projectIds: [],
};

function makeAgent(version: number, definition: CustomAgentDefinition = baseDefinition): CustomAgent {
  return {
    id: 'agent-1',
    version,
    definition,
    createdAt: 1000,
    updatedAt: 1000 + version * 100,
    deletedAt: null,
  };
}

function makeDetail(version: number, definition: CustomAgentDefinition = baseDefinition): CustomAgentDetail {
  return {
    id: 'agent-1',
    version,
    definition,
    created_by: { kind: 'user' },
    created_at: 1000,
    updated_by: { kind: 'agent', agentId: null, conversationId: 'conv-1', runId: 'run-1' },
    updated_at: 1000 + version * 100,
    deleted_at: null,
  };
}

function createStubClient(overrides: Partial<CustomAgentEditorClientPort> = {}): CustomAgentEditorClientPort {
  return {
    get: vi.fn(async () => ({ status: 'ok' as const, agent: makeDetail(3) })),
    create: vi.fn(async () => ({ status: 'ok' as const, agent: makeAgent(1) })),
    update: vi.fn(async () => ({ status: 'ok' as const, agent: makeAgent(4) })),
    delete: vi.fn(async () => ({ status: 'ok' as const, agent: makeAgent(1) })),
    restoreDeleted: vi.fn(async () => ({ status: 'ok' as const, agent: makeAgent(1) })),
    ...overrides,
  };
}

describe('customAgentEditorFlow — 保存冲突处理', () => {
  it('保存命中 version_conflict 后，选择“用我的覆盖”携带最新版本号重提成功', async () => {
    const myDefinition: CustomAgentDefinition = { ...baseDefinition, description: '我的新说明' };
    const update = vi.fn()
      .mockResolvedValueOnce({ status: 'failed' as const, code: 'version_conflict' as const, currentVersion: 3 })
      .mockResolvedValueOnce({ status: 'ok' as const, agent: makeAgent(4, myDefinition) });
    const get = vi.fn(async () => ({ status: 'ok' as const, agent: makeDetail(4, myDefinition) }));
    const client = createStubClient({ update, get });

    const first = await saveCustomAgentDefinition(
      { agentId: 'agent-1', expectedVersion: 2, definition: myDefinition },
      client,
    );
    expect(first).toEqual({ status: 'version_conflict', currentVersion: 3 });

    const resolved = await resolveCustomAgentVersionConflict(
      {
        choice: 'overwrite',
        agentId: 'agent-1',
        currentVersion: 3,
        definition: myDefinition,
      },
      client,
    );
    expect(update).toHaveBeenNthCalledWith(2, {
      id: 'agent-1',
      expected_version: 3,
      definition: myDefinition,
    });
    expect(resolved.status).toBe('overwritten');
    if (resolved.status === 'overwritten') {
      expect(resolved.agent.version).toBe(4);
      expect(resolved.agent.definition.description).toBe('我的新说明');
    }
  });

  it('保存命中 version_conflict 后，选择“查看新的”放弃当前草稿并拉取服务端最新版', async () => {
    const latestDefinition: CustomAgentDefinition = { ...baseDefinition, description: 'Linnya 刚改过的说明' };
    const latestDetail = makeDetail(3, latestDefinition);
    const update = vi.fn();
    const get = vi.fn(async () => ({ status: 'ok' as const, agent: latestDetail }));
    const client = createStubClient({ update, get });

    const resolved = await resolveCustomAgentVersionConflict(
      {
        choice: 'view_latest',
        agentId: 'agent-1',
        currentVersion: 3,
        definition: { ...baseDefinition, description: '将被放弃的本地改动' },
      },
      client,
    );

    expect(update).not.toHaveBeenCalled();
    expect(get).toHaveBeenCalledWith({ id: 'agent-1' });
    expect(resolved).toEqual({ status: 'loaded_latest', detail: latestDetail });
  });

  it('选择“查看新的”但服务端已删时返回 deleted', async () => {
    const client = createStubClient({
      get: vi.fn(async () => ({ status: 'not_found' as const })),
    });

    const resolved = await resolveCustomAgentVersionConflict(
      {
        choice: 'view_latest',
        agentId: 'agent-1',
        currentVersion: 3,
        definition: baseDefinition,
      },
      client,
    );

    expect(resolved).toEqual({ status: 'deleted' });
  });
});

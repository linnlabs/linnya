import { describe, expect, it, vi } from 'vitest';
import type { CustomAgent, CustomAgentDefinition, CustomAgentVersion } from '@app/schemas/custom-agents';
import { CUSTOM_AGENT_MESSAGE_FALLBACKS } from '../definitions/customAgentMessageCatalog';
import type { CustomAgentMessageResolver } from '../definitions/customAgentMessages';
import {
  useCustomAgentVersionHistory,
  type CustomAgentVersionHistoryClientPort,
} from './useCustomAgentVersionHistory';

const message: CustomAgentMessageResolver = (key, params) => {
  let template: string = CUSTOM_AGENT_MESSAGE_FALLBACKS[key];
  if (params) {
    for (const [name, value] of Object.entries(params)) {
      template = template.split(`{${name}}`).join(String(value));
    }
  }
  return template;
};

const baseDefinition: CustomAgentDefinition = {
  name: '审稿',
  description: '逐段检查文稿',
  systemPrompt: '你是编辑。',
  icon: { kind: 'text', text: '审' },
  color: 'rose',
  skills: { mode: 'all' },
  model: { kind: 'inherit' },
  permissionCap: 'inherit',
  invocable: true,
  canDelegate: false,
  projectIds: [],
};

function makeVersion(version: number, createdAt: number, description: string): CustomAgentVersion {
  return {
    agentId: 'agent-1',
    version,
    definition: { ...baseDefinition, description },
    changedBy: version === 2
      ? { kind: 'agent', agentId: null, conversationId: 'conv-1', runId: 'run-1' }
      : { kind: 'user' },
    createdAt,
    restoredFrom: null,
  };
}

function makeAgent(version: number, description: string): CustomAgent {
  return {
    id: 'agent-1',
    version,
    definition: { ...baseDefinition, description },
    createdAt: 1000,
    updatedAt: 5000,
    deletedAt: null,
  };
}

describe('useCustomAgentVersionHistory', () => {
  it('切换历史版本并直接恢复：成功后关闭历史、回调刷新编辑页并提示恢复时间', async () => {
    const v1 = makeVersion(1, 1000, '第一版说明');
    const v2 = makeVersion(2, 2000, '第二版说明');
    const restoredAgent = makeAgent(3, '第一版说明');

    const client: CustomAgentVersionHistoryClientPort = {
      versions: vi.fn(async () => ({
        status: 'ok' as const,
        versions: [
          { version: 1, created_at: 1000, changed_by: { kind: 'user' as const }, restored: false },
          {
            version: 2,
            created_at: 2000,
            changed_by: { kind: 'agent' as const, agentId: null, conversationId: 'c1', runId: 'r1' },
            restored: false,
          },
        ],
      })),
      version: vi.fn(async ({ version }) => ({
        status: 'ok' as const,
        version: version === 1 ? v1 : v2,
      })),
      restoreVersion: vi.fn(async () => ({
        status: 'ok' as const,
        agent: restoredAgent,
      })),
    };

    const notify = vi.fn();
    const onRestored = vi.fn();
    const refreshList = vi.fn();
    const history = useCustomAgentVersionHistory({
      client,
      message,
      formatTime: ms => (ms === 1000 ? '昨天 10:00' : '今天 14:30'),
      notify,
      onRestored,
      onDeletedElsewhere: vi.fn(),
      refreshList,
    });

    await history.open('agent-1', 2);
    expect(history.active.value).toBe(true);
    expect(history.versions.value.map(item => item.version)).toEqual([2, 1]);
    expect(history.selectedVersionNumber.value).toBe(2);

    await history.selectVersion(1);
    expect(history.selectedVersion.value?.definition.description).toBe('第一版说明');

    await history.restoreSelected();
    expect(client.restoreVersion).toHaveBeenCalledWith({
      id: 'agent-1',
      version: 1,
      expected_version: 2,
    });
    expect(history.active.value).toBe(false);
    expect(onRestored).toHaveBeenCalledWith(restoredAgent);
    expect(refreshList).toHaveBeenCalled();
    expect(notify).toHaveBeenCalledWith('已恢复到 昨天 10:00 的版本', 'success');
  });

  it('恢复遇到 version_conflict 时提示并重新读取版本列表，切到最新版供查看', async () => {
    const v1 = makeVersion(1, 1000, '第一版');
    const v2 = makeVersion(2, 2000, '第二版');
    const v3 = makeVersion(3, 3000, '别处刚改的第三版');

    const versionsMock = vi.fn()
      .mockResolvedValueOnce({
        status: 'ok' as const,
        versions: [
          { version: 2, created_at: 2000, changed_by: { kind: 'user' as const }, restored: false },
          { version: 1, created_at: 1000, changed_by: { kind: 'user' as const }, restored: false },
        ],
      })
      .mockResolvedValueOnce({
        status: 'ok' as const,
        versions: [
          { version: 3, created_at: 3000, changed_by: { kind: 'user' as const }, restored: false },
          { version: 2, created_at: 2000, changed_by: { kind: 'user' as const }, restored: false },
          { version: 1, created_at: 1000, changed_by: { kind: 'user' as const }, restored: false },
        ],
      });

    const client: CustomAgentVersionHistoryClientPort = {
      versions: versionsMock,
      version: vi.fn(async ({ version }) => ({
        status: 'ok' as const,
        version: version === 3 ? v3 : version === 2 ? v2 : v1,
      })),
      restoreVersion: vi.fn(async () => ({
        status: 'failed' as const,
        code: 'version_conflict' as const,
        currentVersion: 3,
      })),
    };

    const notify = vi.fn();
    const onRestored = vi.fn();
    const history = useCustomAgentVersionHistory({
      client,
      message,
      formatTime: ms => `${ms}`,
      notify,
      onRestored,
      onDeletedElsewhere: vi.fn(),
      refreshList: vi.fn(),
    });

    await history.open('agent-1', 2);
    await history.selectVersion(1);
    await history.restoreSelected();

    expect(history.active.value).toBe(true);
    expect(onRestored).not.toHaveBeenCalled();
    expect(notify).toHaveBeenCalledWith('它刚被修改过，请再看一下最新版本', 'info');
    expect(history.currentVersion.value).toBe(3);
    expect(history.versions.value.map(item => item.version)).toEqual([3, 2, 1]);
    expect(history.selectedVersionNumber.value).toBe(3);
    expect(history.selectedVersion.value?.definition.description).toBe('别处刚改的第三版');
  });
});

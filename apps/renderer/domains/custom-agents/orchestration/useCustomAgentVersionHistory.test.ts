import { nextTick, ref } from 'vue';
import { describe, expect, it, vi } from 'vitest';
import type { CustomAgent, CustomAgentDefinition, CustomAgentVersion } from '@app/schemas/custom-agents';
import type { CustomAgentDetail, CustomAgentVersionResult } from '@app/schemas/custom-agent-requests';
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
  color: { background: 'rose', tone: 'soft', glyph: null },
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

function makeDetail(version: number, description: string): CustomAgentDetail {
  return {
    id: 'agent-1',
    version,
    definition: { ...baseDefinition, description },
    created_at: 1000,
    updated_at: 5000,
    deleted_at: null,
    created_by: { kind: 'user' },
    updated_by: { kind: 'user' },
  };
}

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
}

describe('useCustomAgentVersionHistory', () => {
  it('切换历史版本并直接恢复：成功后关闭历史、回调刷新编辑页并提示恢复时间', async () => {
    const v1 = makeVersion(1, 1000, '第一版说明');
    const v2 = makeVersion(2, 2000, '第二版说明');
    const restoredAgent = makeAgent(3, '第一版说明');

    const client: CustomAgentVersionHistoryClientPort = {
      get: vi.fn(async () => ({ status: 'ok' as const, agent: makeDetail(2, '第二版说明') })),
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

  it('先点未缓存版本再切回已缓存版本时，慢请求晚到不会盖掉当前显示，且加载中不允许恢复', async () => {
    const v1 = makeVersion(1, 1000, '第一版');
    const v2 = makeVersion(2, 2000, '第二版');
    const v3 = makeVersion(3, 3000, '第三版');
    const slowV1 = createDeferred<CustomAgentVersionResult>();

    const restoreVersion = vi.fn(async () => ({
      status: 'ok' as const,
      agent: makeAgent(4, '第二版'),
    }));

    const client: CustomAgentVersionHistoryClientPort = {
      get: vi.fn(async () => ({ status: 'ok' as const, agent: makeDetail(3, '第三版') })),
      versions: vi.fn(async () => ({
        status: 'ok' as const,
        versions: [
          { version: 3, created_at: 3000, changed_by: { kind: 'user' as const }, restored: false },
          { version: 2, created_at: 2000, changed_by: { kind: 'user' as const }, restored: false },
          { version: 1, created_at: 1000, changed_by: { kind: 'user' as const }, restored: false },
        ],
      })),
      version: vi.fn(async ({ version }) => {
        if (version === 1) return slowV1.promise;
        return { status: 'ok' as const, version: version === 3 ? v3 : v2 };
      }),
      restoreVersion,
    };

    const history = useCustomAgentVersionHistory({
      client,
      message,
      formatTime: ms => `${ms}`,
      notify: vi.fn(),
      onRestored: vi.fn(),
      onDeletedElsewhere: vi.fn(),
      refreshList: vi.fn(),
    });

    await history.open('agent-1', 3);
    // 先把第 2 版读进缓存。
    await history.selectVersion(2);
    expect(history.selectedVersion.value?.version).toBe(2);

    // 点未缓存的第 1 版（慢请求在途）：此时正在加载，不允许恢复。
    const pendingV1 = history.selectVersion(1);
    expect(history.detailLoading.value).toBe(true);
    await history.restoreSelected();
    expect(restoreVersion).not.toHaveBeenCalled();

    // 趁第 1 版未回来切回已缓存的第 2 版，再让第 1 版晚到。
    await history.selectVersion(2);
    expect(history.detailLoading.value).toBe(false);
    expect(history.selectedVersion.value?.version).toBe(2);

    slowV1.resolve({ status: 'ok', version: v1 });
    await pendingV1;

    // 晚到的第 1 版不得盖掉正在显示的第 2 版，恢复必须以显示中的第 2 版为准。
    expect(history.selectedVersionNumber.value).toBe(2);
    expect(history.selectedVersion.value?.version).toBe(2);
    expect(history.selectedVersion.value?.definition.description).toBe('第二版');

    await history.restoreSelected();
    expect(restoreVersion).toHaveBeenCalledWith({
      id: 'agent-1',
      version: 2,
      expected_version: 3,
    });
  });

  it('查看历史版本时该 Agent 在别处被删除会一起退回列表且只提示一次；未被删时保持打开', async () => {
    const v1 = makeVersion(1, 1000, '第一版');
    const changeSeq = ref(0);
    const getMock = vi.fn()
      .mockResolvedValueOnce({ status: 'ok' as const, agent: makeDetail(1, '第一版') })
      .mockResolvedValueOnce({ status: 'deleted' as const, agent: makeDetail(1, '第一版') });

    const client: CustomAgentVersionHistoryClientPort = {
      get: getMock,
      versions: vi.fn(async () => ({
        status: 'ok' as const,
        versions: [
          { version: 1, created_at: 1000, changed_by: { kind: 'user' as const }, restored: false },
        ],
      })),
      version: vi.fn(async () => ({ status: 'ok' as const, version: v1 })),
      restoreVersion: vi.fn(async () => ({ status: 'ok' as const, agent: makeAgent(2, '第一版') })),
    };

    const notify = vi.fn();
    const onDeletedElsewhere = vi.fn();
    const history = useCustomAgentVersionHistory({
      client,
      message,
      formatTime: ms => `${ms}`,
      notify,
      onRestored: vi.fn(),
      onDeletedElsewhere,
      refreshList: vi.fn(),
      getChangeSeq: () => changeSeq.value,
    });

    await history.open('agent-1', 1);
    expect(history.active.value).toBe(true);

    // 第一次远端变动不是删除本 Agent：历史页继续停留。
    changeSeq.value += 1;
    await nextTick();
    await vi.waitFor(() => { expect(getMock).toHaveBeenCalledTimes(1); });
    expect(history.active.value).toBe(true);
    expect(notify).not.toHaveBeenCalled();

    // 第二次远端变动发现本 Agent 已被删：关闭历史页、通知编辑侧退回列表、提示只出现一次。
    changeSeq.value += 1;
    await nextTick();
    await vi.waitFor(() => { expect(onDeletedElsewhere).toHaveBeenCalledTimes(1); });
    expect(history.active.value).toBe(false);
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenCalledWith('“审稿”已在别处被删除。', 'info');

    history.dispose();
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
      get: vi.fn(async () => ({ status: 'ok' as const, agent: makeDetail(2, '第二版') })),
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

import { describe, expect, it, vi } from 'vitest';
import { CUSTOM_AGENT_RESTORE_WINDOW_MS, type CustomAgent } from '@app/schemas/custom-agents';
import { CUSTOM_AGENT_MESSAGE_FALLBACKS } from '../definitions/customAgentMessageCatalog';
import type { CustomAgentMessageResolver } from '../definitions/customAgentMessages';
import { DAY_MS } from '../functions/customAgentRetention';
import {
  useRecentlyDeletedCustomAgents,
  type CustomAgentDeletedItem,
  type RecentlyDeletedCustomAgentsClientPort,
} from './useRecentlyDeletedCustomAgents';

const message: CustomAgentMessageResolver = (key, params) => {
  let template: string = CUSTOM_AGENT_MESSAGE_FALLBACKS[key];
  if (params) {
    for (const [name, value] of Object.entries(params)) {
      template = template.split(`{${name}}`).join(String(value));
    }
  }
  return template;
};

function makeDeletedItem(id: string, name: string, deletedAt: number): CustomAgentDeletedItem {
  return {
    id,
    version: 1,
    name,
    description: '说明',
    icon: { kind: 'text', text: name[0] ?? 'A' },
    color: { background: 'rose', tone: 'soft', glyph: null },
    project_ids: [],
    model: { kind: 'inherit' },
    permission_cap: 'inherit',
    updated_at: deletedAt - 1000,
    deleted_at: deletedAt,
    invocable: true,
    can_delegate: false,
  };
}

function makeRestoredAgent(id: string, name: string): CustomAgent {
  return {
    id,
    version: 2,
    definition: {
      name,
      description: '说明',
      systemPrompt: '提示词',
      icon: { kind: 'text', text: name[0] ?? 'A' },
      color: { background: 'rose', tone: 'soft', glyph: null },
      skills: { mode: 'all' },
      model: { kind: 'inherit' },
      permissionCap: 'inherit',
      invocable: true,
      canDelegate: false,
      projectIds: [],
    },
    createdAt: 1000,
    updatedAt: 5000,
    deletedAt: null,
  };
}

describe('useRecentlyDeletedCustomAgents', () => {
  it('过滤已过期项；恢复遇重名弹出改名恢复并预填“审稿 2”，再重名就地报错，换名后恢复成功', async () => {
    const nowMs = 100 * DAY_MS;
    const validItem = makeDeletedItem('del-1', '审稿', nowMs - 3 * DAY_MS);
    const expiredItem = makeDeletedItem('del-expired', '过期助手', nowMs - CUSTOM_AGENT_RESTORE_WINDOW_MS - 1000);

    const restoreDeleted = vi.fn()
      .mockResolvedValueOnce({ status: 'failed' as const, code: 'name_conflict' as const, name: '审稿' })
      .mockResolvedValueOnce({ status: 'failed' as const, code: 'name_conflict' as const, name: '审稿 2' })
      .mockResolvedValueOnce({ status: 'ok' as const, agent: makeRestoredAgent('del-1', '审稿 3') });

    const client: RecentlyDeletedCustomAgentsClientPort = {
      listDeleted: vi.fn(async () => ({ agents: [validItem, expiredItem] })),
      restoreDeleted,
    };

    const notify = vi.fn();
    const onRestored = vi.fn();
    const flow = useRecentlyDeletedCustomAgents({
      client,
      message,
      notify,
      getActiveNames: () => ['审稿'],
      onRestored,
      refreshActiveList: vi.fn(),
      now: () => nowMs,
    });

    await flow.refresh();
    expect(flow.deletedAgents.value.map(item => item.id)).toEqual(['del-1']);

    // 直接恢复撞重名 → 弹出“换个名称恢复”且预填“审稿 2”。
    await flow.restore(validItem);
    expect(flow.renameModal.value).toMatchObject({
      id: 'del-1',
      draftName: '审稿 2',
      error: '',
    });

    // 提交“审稿 2”依然重名 → 弹窗保持打开并在输入框下方写错。
    await flow.submitRenameRestore();
    expect(flow.renameModal.value?.error).toBe('这个名称已被占用，请换一个。');

    // 改为“审稿 3”后恢复成功。
    flow.updateRenameDraft('审稿 3');
    expect(flow.renameModal.value?.error).toBe('');
    await flow.submitRenameRestore();

    expect(restoreDeleted).toHaveBeenLastCalledWith({ id: 'del-1', name: '审稿 3' });
    expect(flow.renameModal.value).toBeNull();
    expect(onRestored).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenCalledWith('已恢复“审稿 3”', 'success');
    flow.dispose();
  });

  it('点击恢复时刚好过期则用现有文案提示并重读列表', async () => {
    const nowMs = 100 * DAY_MS;
    const item = makeDeletedItem('del-2', '临时', nowMs - 29 * DAY_MS);
    const listDeleted = vi.fn()
      .mockResolvedValueOnce({ agents: [item] })
      .mockResolvedValueOnce({ agents: [] });

    const client: RecentlyDeletedCustomAgentsClientPort = {
      listDeleted,
      restoreDeleted: vi.fn(async () => ({
        status: 'failed' as const,
        code: 'restore_expired' as const,
        deletedAt: item.deleted_at,
      })),
    };

    const notify = vi.fn();
    const flow = useRecentlyDeletedCustomAgents({
      client,
      message,
      notify,
      getActiveNames: () => [],
      onRestored: vi.fn(),
      refreshActiveList: vi.fn(),
      now: () => nowMs,
    });

    await flow.refresh();
    await flow.restore(item);

    expect(notify).toHaveBeenCalledWith('已超过 30 天恢复期限，无法恢复。', 'error');
    expect(listDeleted).toHaveBeenCalledTimes(2);
    flow.dispose();
  });
});

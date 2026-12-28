import { nextTick, ref } from 'vue';
import { describe, expect, it, vi } from 'vitest';
import type { CustomAgent, CustomAgentDefinition } from '@app/schemas/custom-agents';
import type { CustomAgentDetail } from '@app/schemas/custom-agent-requests';
import { CUSTOM_AGENT_MESSAGE_FALLBACKS } from '../definitions/customAgentMessageCatalog';
import type { CustomAgentMessageResolver } from '../definitions/customAgentMessages';
import type { CustomAgentEditorClientPort } from './customAgentEditorFlow';
import { useCustomAgentEditorSession } from './useCustomAgentEditorSession';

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
  description: '逐段检查文稿问题',
  systemPrompt: '你是严格的编辑。',
  icon: { kind: 'text', text: '审' },
  color: { background: 'rose', tone: 'soft', glyph: null },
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
    get: vi.fn(async () => ({ status: 'ok' as const, agent: makeDetail(2) })),
    create: vi.fn(async () => ({ status: 'ok' as const, agent: makeAgent(1) })),
    update: vi.fn(async () => ({ status: 'ok' as const, agent: makeAgent(3) })),
    delete: vi.fn(async () => ({ status: 'ok' as const, agent: makeAgent(2) })),
    restoreDeleted: vi.fn(async () => ({ status: 'ok' as const, agent: makeAgent(2) })),
    ...overrides,
  };
}

async function flushMicrotasks(): Promise<void> {
  await nextTick();
  await Promise.resolve();
  await Promise.resolve();
}

describe('useCustomAgentEditorSession', () => {
  it('收到推送时：无未保存改动自动换新，有本地改动不覆盖', async () => {
    const v2 = makeDetail(2, { ...baseDefinition, description: 'v2 说明' });
    const v3 = makeDetail(3, { ...baseDefinition, description: 'v3 远端说明' });
    const v4 = makeDetail(4, { ...baseDefinition, description: 'v4 远端说明' });
    const get = vi.fn()
      .mockResolvedValueOnce({ status: 'ok' as const, agent: v2 })
      .mockResolvedValueOnce({ status: 'ok' as const, agent: v3 })
      .mockResolvedValueOnce({ status: 'ok' as const, agent: v4 });
    const changeSeq = ref(0);
    const session = useCustomAgentEditorSession({
      client: createStubClient({ get }),
      message,
      notify: vi.fn(),
      applyAgent: vi.fn(),
      refreshList: vi.fn(),
      getChangeSeq: () => changeSeq.value,
    });

    await session.openExisting('agent-1');
    expect(session.draft.value?.description).toBe('v2 说明');
    expect(session.isDirty.value).toBe(false);

    // 干净态收到推送，直接换成最新版。
    changeSeq.value += 1;
    await flushMicrotasks();
    expect(session.draft.value?.description).toBe('v3 远端说明');
    expect(session.editingDetail.value?.version).toBe(3);

    // 本地有改动后再收到推送，保留本地草稿不覆盖。
    session.updateDraft({ ...session.draft.value!, description: '我的本地草稿' });
    expect(session.isDirty.value).toBe(true);
    changeSeq.value += 1;
    await flushMicrotasks();
    expect(session.draft.value?.description).toBe('我的本地草稿');
    expect(session.editingDetail.value?.version).toBe(3);

    session.dispose();
  });

  it('保存命中 version_conflict 时支持“用我的覆盖”和“查看新的”两种选择', async () => {
    const v2 = makeDetail(2, baseDefinition);
    const myDefinition: CustomAgentDefinition = { ...baseDefinition, description: '我的新说明' };
    const v4Detail = makeDetail(4, myDefinition);
    const latestV3 = makeDetail(3, { ...baseDefinition, description: 'Linnya 刚改过的说明' });

    // 场景一：选择“用我的覆盖”
    const updateOverwrite = vi.fn()
      .mockResolvedValueOnce({ status: 'failed' as const, code: 'version_conflict' as const, currentVersion: 3 })
      .mockResolvedValueOnce({ status: 'ok' as const, agent: makeAgent(4, myDefinition) });
    const getOverwrite = vi.fn()
      .mockResolvedValueOnce({ status: 'ok' as const, agent: v2 })
      .mockResolvedValueOnce({ status: 'ok' as const, agent: v4Detail });
    const applyAgent = vi.fn();
    const notify = vi.fn();
    const overwriteSession = useCustomAgentEditorSession({
      client: createStubClient({ get: getOverwrite, update: updateOverwrite }),
      message,
      notify,
      applyAgent,
      refreshList: vi.fn(),
    });

    await overwriteSession.openExisting('agent-1');
    overwriteSession.updateDraft({ ...overwriteSession.draft.value!, description: '我的新说明' });
    await overwriteSession.save();
    expect(overwriteSession.conflictState.value).toEqual({ agentId: 'agent-1', currentVersion: 3 });

    await overwriteSession.resolveConflict('overwrite');
    expect(updateOverwrite).toHaveBeenNthCalledWith(2, {
      id: 'agent-1',
      expected_version: 3,
      definition: myDefinition,
    });
    expect(overwriteSession.conflictState.value).toBeNull();
    expect(overwriteSession.editingDetail.value).toEqual(v4Detail);
    expect(overwriteSession.isDirty.value).toBe(false);
    expect(applyAgent).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenCalledWith('已保存。', 'success');
    overwriteSession.dispose();

    // 场景二：选择“查看新的”
    const updateViewLatest = vi.fn()
      .mockResolvedValueOnce({ status: 'failed' as const, code: 'version_conflict' as const, currentVersion: 3 });
    const getViewLatest = vi.fn()
      .mockResolvedValueOnce({ status: 'ok' as const, agent: v2 })
      .mockResolvedValueOnce({ status: 'ok' as const, agent: latestV3 });
    const viewLatestSession = useCustomAgentEditorSession({
      client: createStubClient({ get: getViewLatest, update: updateViewLatest }),
      message,
      notify: vi.fn(),
      applyAgent: vi.fn(),
      refreshList: vi.fn(),
    });

    await viewLatestSession.openExisting('agent-1');
    viewLatestSession.updateDraft({ ...viewLatestSession.draft.value!, description: '将被放弃的本地改动' });
    await viewLatestSession.save();
    expect(viewLatestSession.conflictState.value).toEqual({ agentId: 'agent-1', currentVersion: 3 });

    await viewLatestSession.resolveConflict('view_latest');
    expect(updateViewLatest).toHaveBeenCalledTimes(1);
    expect(viewLatestSession.draft.value?.description).toBe('Linnya 刚改过的说明');
    expect(viewLatestSession.editingDetail.value?.version).toBe(3);
    expect(viewLatestSession.isDirty.value).toBe(false);
    viewLatestSession.dispose();
  });

  it('保存成功后读详情读不到时，按已删除处理并回到列表', async () => {
    const v2 = makeDetail(2, baseDefinition);
    const get = vi.fn()
      .mockResolvedValueOnce({ status: 'ok' as const, agent: v2 })
      .mockResolvedValueOnce({ status: 'not_found' as const });
    const notify = vi.fn();
    const session = useCustomAgentEditorSession({
      client: createStubClient({ get }),
      message,
      notify,
      applyAgent: vi.fn(),
      refreshList: vi.fn(),
    });

    await session.openExisting('agent-1');
    session.updateDraft({ ...session.draft.value!, description: '改完刚好被删' });
    await session.save();

    expect(session.mode.value).toBe('list');
    expect(notify).toHaveBeenCalledWith('该 Agent 已被删除。', 'info');
    session.dispose();
  });

  it('编辑期间在别处被删时提示并回到列表', async () => {
    const v2 = makeDetail(2, baseDefinition);
    const get = vi.fn()
      .mockResolvedValueOnce({ status: 'ok' as const, agent: v2 })
      .mockResolvedValueOnce({ status: 'not_found' as const });
    const changeSeq = ref(0);
    const notify = vi.fn();
    const session = useCustomAgentEditorSession({
      client: createStubClient({ get }),
      message,
      notify,
      applyAgent: vi.fn(),
      refreshList: vi.fn(),
      getChangeSeq: () => changeSeq.value,
    });

    await session.openExisting('agent-1');
    expect(session.mode.value).toBe('edit');

    changeSeq.value += 1;
    await flushMicrotasks();

    expect(session.mode.value).toBe('list');
    expect(session.draft.value).toBeNull();
    expect(notify).toHaveBeenCalledWith('“审稿”已在别处被删除。', 'info');
    session.dispose();
  });

  it('离开确认：无改动直接放行，有改动时支持“继续编辑”和“放弃”', async () => {
    const session = useCustomAgentEditorSession({
      client: createStubClient(),
      message,
      notify: vi.fn(),
      applyAgent: vi.fn(),
      refreshList: vi.fn(),
    });

    session.startNew({ usedColors: [], defaultProjectId: null });
    expect(await session.confirmCanLeave()).toBe(true);
    expect(session.discardDialogVisible.value).toBe(false);

    // 写入改动后触发离开询问：先选“继续编辑”，保留现场。
    session.updateDraft({ ...session.draft.value!, name: '临时助手' });
    const stayPromise = session.confirmCanLeave();
    expect(session.discardDialogVisible.value).toBe(true);
    session.resolveDiscardDialog(false);
    expect(await stayPromise).toBe(false);
    expect(session.mode.value).toBe('create');
    expect(session.draft.value?.name).toBe('临时助手');

    // 再触发离开询问并选“放弃”：清空草稿并回到列表。
    const leavePromise = session.confirmCanLeave();
    expect(session.discardDialogVisible.value).toBe(true);
    session.resolveDiscardDialog(true);
    expect(await leavePromise).toBe(true);
    expect(session.mode.value).toBe('list');
    expect(session.draft.value).toBeNull();

    session.dispose();
  });

  it('保存只在真的存上时返回 true，且此时列表已经是新内容；重名和版本冲突返回 false', async () => {
    const saveWith = async (update: CustomAgentEditorClientPort['update']) => {
      const applied: number[] = [];
      const session = useCustomAgentEditorSession({
        client: createStubClient({ update }),
        message,
        notify: vi.fn(),
        applyAgent: agent => { applied.push(agent.version); },
        refreshList: vi.fn(),
      });
      await session.openExisting('agent-1');
      session.updateDraft({ ...session.draft.value!, description: '改了一句' });
      const saved = await session.save();
      session.dispose();
      return { saved, applied };
    };

    expect(await saveWith(async () => ({ status: 'ok', agent: makeAgent(3) })))
      .toEqual({ saved: true, applied: [3] });
    expect(await saveWith(async () => ({ status: 'failed', code: 'name_conflict', name: '审稿' })))
      .toEqual({ saved: false, applied: [] });
    expect(await saveWith(async () => ({ status: 'failed', code: 'version_conflict', currentVersion: 3 })))
      .toEqual({ saved: false, applied: [] });
  });
});

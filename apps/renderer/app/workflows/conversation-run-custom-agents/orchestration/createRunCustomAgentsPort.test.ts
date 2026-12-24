import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  listForConversationRuns: vi.fn(),
  undoConversationRunChange: vi.fn(),
  openCustomAgents: vi.fn(),
  show: vi.fn(),
  noteChanged: vi.fn(),
  currentProjectId: null as string | null,
}));

vi.mock('@/domains/custom-agents', () => ({
  customAgentsClient: {
    get: mocks.get,
    listForConversationRuns: mocks.listForConversationRuns,
    undoConversationRunChange: mocks.undoConversationRunChange,
  },
  refreshCustomAgents: vi.fn(),
  useCustomAgentsStore: () => ({ noteChanged: mocks.noteChanged }),
  useCustomAgentLocalization: () => ({
    customAgentMessage: (key: string, params?: Record<string, string | number>) => (
      params ? `${key}:${JSON.stringify(params)}` : key
    ),
  }),
}));
vi.mock('@/domains/model-configuration', () => ({
  useModelCatalogReadModel: () => ({ models: { value: [] } }),
}));
vi.mock('@/domains/workspace/store', () => ({
  useWorkspaceProjectsStore: () => ({ projects: [] }),
}));
vi.mock('@/app/notification', () => ({
  useNotificationStore: () => ({ show: mocks.show }),
}));
vi.mock('@/app/navigation', () => ({
  useNavigationScope: () => ({
    get currentProjectId() { return mocks.currentProjectId; },
  }),
}));
vi.mock('@/shared/ports/workspaceNavigationPort', () => ({
  getWorkspaceNavigationPort: () => ({ openCustomAgents: mocks.openCustomAgents }),
}));

import type { ConversationRunCustomAgent } from '@app/schemas/custom-agent-requests';
import { createRunCustomAgentsPort } from './createRunCustomAgentsPort';

const definition = {
  name: '审稿',
  description: '给文章挑毛病',
  systemPrompt: '逐处指出问题',
  icon: { kind: 'text' as const, text: '审' },
  color: { background: 'rose', tone: 'soft', glyph: null } as const,
  skills: { mode: 'all' as const },
  model: { kind: 'inherit' as const },
  permissionCap: 'inherit' as const,
  invocable: true,
  canDelegate: false,
  projectIds: [],
};

const agent = {
  id: 'agent-1',
  version: 2,
  definition,
  createdAt: 1,
  updatedAt: 2,
  deletedAt: null,
};

const updatedItem: ConversationRunCustomAgent = {
  agent_id: 'agent-1',
  name: '审稿',
  icon: { kind: 'text', text: '审' },
  color: { background: 'rose' as const, tone: 'soft' as const, glyph: null },
  action: 'updated',
  changed_fields: ['description'],
  deleted: false,
  can_undo: true,
  undone: false,
};

describe('createRunCustomAgentsPort', () => {
  beforeEach(() => {
    mocks.get.mockReset();
    mocks.listForConversationRuns.mockReset();
    mocks.undoConversationRunChange.mockReset();
    mocks.openCustomAgents.mockReset();
    mocks.show.mockReset();
    mocks.noteChanged.mockReset();
    mocks.currentProjectId = null;
    mocks.get.mockResolvedValue({ status: 'ok', agent });
    mocks.listForConversationRuns.mockResolvedValue({ agents: [updatedItem] });
    mocks.undoConversationRunChange.mockResolvedValue({ status: 'ok', agent });
  });

  it('同一个 Agent 在两轮里都改过，撤销第一轮的卡片发出第一轮的运行编号', async () => {
    const port = createRunCustomAgentsPort();
    const first = await port.list({ conversationId: 'conv-1', rootRunIds: ['run-1'] });
    await port.list({ conversationId: 'conv-1', rootRunIds: ['run-2'] });
    const firstCard = first[0];
    if (!firstCard) throw new Error('expected first card');

    await port.act(firstCard, 'undo', { conversationId: 'conv-1', rootRunIds: ['run-1'] });

    expect(mocks.undoConversationRunChange).toHaveBeenCalledWith({
      conversation_id: 'conv-1',
      root_run_ids: ['run-1'],
      agent_id: 'agent-1',
    });
  });

  it('修改撤销后，卡片写已撤销，不再说改了哪些字段，也不再给撤销', async () => {
    mocks.listForConversationRuns.mockResolvedValue({ agents: [{ ...updatedItem, can_undo: false, undone: true }] });
    const [card] = await createRunCustomAgentsPort().list({ conversationId: 'conv-1', rootRunIds: ['run-1'] });
    expect(card).toMatchObject({ summary: 'customAgents.card.undone', deleted: false });
    expect(card?.actions.map(action => action.id)).toEqual(['view']);
  });

  it('查看 Agent 时带上当前所在范围的项目', async () => {
    const port = createRunCustomAgentsPort();
    const cards = await port.list({ conversationId: 'conv-1', rootRunIds: ['run-1'] });
    const card = cards[0];
    if (!card) throw new Error('expected card');

    mocks.currentProjectId = 'project-current';
    await port.act(card, 'view', { conversationId: 'conv-1', rootRunIds: ['run-1'] });
    expect(mocks.openCustomAgents).toHaveBeenLastCalledWith({
      projectId: 'project-current',
      agentId: 'agent-1',
    });

    mocks.currentProjectId = null;
    await port.act(card, 'view', { conversationId: 'conv-1', rootRunIds: ['run-1'] });
    expect(mocks.openCustomAgents).toHaveBeenLastCalledWith({
      projectId: null,
      agentId: 'agent-1',
    });
  });
});

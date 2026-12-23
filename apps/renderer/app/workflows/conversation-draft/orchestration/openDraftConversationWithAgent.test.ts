// @vitest-environment jsdom

import { createPinia, setActivePinia } from 'pinia';
import { computed } from 'vue';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useNavigationScope } from '@/app/navigation';
import {
  registerUserAgentDirectoryPort,
  type UserAgentDirectoryPort,
} from '@/domains/conversation/features/user-agents';
import { registerComposerInputFocus } from '@/domains/conversation/features/composer-focus';
import { useAssistantStore } from '@/domains/conversation/store/assistantStore';
import { openDraftConversationWithAgent } from './openDraftConversationWithAgent';

const mocks = vi.hoisted(() => ({
  openDraftConversation: vi.fn<(scope: unknown) => Promise<boolean>>(),
  updateSelectedAgent: vi.fn(async (_conversationId: string, selectedAgentId: string | null) => selectedAgentId),
}));

vi.mock('@/shared/ports/workspaceNavigationPort', () => ({
  getWorkspaceNavigationPort: () => ({ openDraftConversation: mocks.openDraftConversation }),
}));

vi.mock('@/domains/conversation/history/services/historyApiService', () => ({
  historyApiService: { updateSelectedAgent: mocks.updateSelectedAgent },
}));

let unregisterFocus: (() => void) | null = null;

function registerAgentDirectory(): void {
  const directory: UserAgentDirectoryPort = {
    agents: computed(() => [{
      agentId: 'custom:agent-1',
      name: '审稿',
      description: '检查文稿',
      icon: { kind: 'text', text: '审' },
      color: { background: 'blue', tone: 'soft', glyph: null },
      projectIds: [],
      model: { kind: 'inherit' },
      permissionCap: 'inherit',
    }]),
    ready: computed(() => true),
    projects: computed(() => []),
    resolveDeletedAgentName: async () => null,
  };
  registerUserAgentDirectoryPort(directory);
}

describe('openDraftConversationWithAgent', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    mocks.openDraftConversation.mockReset();
    mocks.updateSelectedAgent.mockClear();
    registerAgentDirectory();
  });

  afterEach(() => {
    unregisterFocus?.();
    unregisterFocus = null;
    registerUserAgentDirectoryPort(null);
  });

  it('进入新对话后选中指定 Agent、保留未发送草稿并聚焦输入框', async () => {
    const scope = { kind: 'project' as const, projectId: 'p1' };
    useNavigationScope().startDraft(scope);
    const assistantStore = useAssistantStore();
    assistantStore.setInputText('还没发出去的草稿');
    const focus = vi.fn(() => true);
    unregisterFocus = registerComposerInputFocus(focus);
    mocks.openDraftConversation.mockResolvedValue(true);

    await openDraftConversationWithAgent(scope, 'agent-1');

    expect(mocks.openDraftConversation).toHaveBeenCalledWith(scope);
    expect(assistantStore.activeConversation?.selectedAgentId).toBe('custom:agent-1');
    expect(assistantStore.inputText).toBe('还没发出去的草稿');
    expect(mocks.updateSelectedAgent).toHaveBeenCalledWith(
      assistantStore.activeConversation?.id,
      'custom:agent-1',
      'p1',
    );
    expect(focus).toHaveBeenCalledOnce();
  });

  it('用户取消离开当前页面时不选中 Agent 也不聚焦输入框', async () => {
    const scope = { kind: 'project' as const, projectId: 'p1' };
    const focus = vi.fn(() => true);
    unregisterFocus = registerComposerInputFocus(focus);
    mocks.openDraftConversation.mockResolvedValue(false);

    await openDraftConversationWithAgent(scope, 'agent-1');

    expect(mocks.updateSelectedAgent).not.toHaveBeenCalled();
    expect(useAssistantStore().activeConversation).toBeNull();
    expect(focus).not.toHaveBeenCalled();
  });
});

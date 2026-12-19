// @vitest-environment jsdom
import { computed, effectScope, ref } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import { beforeEach, describe, expect, it } from 'vitest';
import { useConversationDelegationLinkStore } from '../../features/conversation-delegation-links';
import { useConversationActivityStore } from '../../features/conversation-activity/store/conversationActivityStore';
import type { ConversationListItem } from '../../history/services/historyApiService';
import { getVisibleSidebarConversations } from './sidebarChatListView';
import { useDelegatedConversationFolding } from './useDelegatedConversationFolding';

function conversation(id: string, isPinned = false): ConversationListItem {
  return {
    conversation_id: id, title: id, created_at: 1, last_event_at: 1, event_count: 1, user_message_count: 1,
    project_id: 'project', is_pinned: isPinned, selected_agent_id: null,
  };
}

function mount(items: ConversationListItem[]) {
  const conversations = ref(items);
  const searching = ref(false);
  const active = ref<string | null>(null);
  const folding = effectScope().run(() => useDelegatedConversationFolding({
    conversations: computed(() => conversations.value),
    enabled: computed(() => !searching.value),
    activeConversationId: computed(() => active.value),
  }));
  if (!folding) throw new Error('折叠未建立');
  const rows = (): string[] => folding.withDelegated(folding.rootConversations.value).map(item => item.conversation_id);
  return { conversations, searching, active, folding, rows };
}

beforeEach(() => {
  setActivePinia(createPinia());
  useConversationDelegationLinkStore().replace({ links: [
    { conversation_id: 'research', lead_conversation_id: 'lead' },
    { conversation_id: 'draft', lead_conversation_id: 'lead' },
    { conversation_id: 'follow-up', lead_conversation_id: 'research' },
  ] });
});

describe('侧栏被派对话折叠', () => {
  it('默认折在派它的对话下面，展开后逐段列出，再派出去的也在同一组', () => {
    const { folding, rows } = mount(['draft', 'lead', 'other', 'follow-up', 'research'].map(id => conversation(id)));
    expect(rows()).toEqual(['lead', 'other']);
    expect(folding.delegatedGroupOf('lead')).toMatchObject({ count: 3, expanded: false });
    folding.toggleDelegated('lead');
    expect(rows()).toEqual(['lead', 'draft', 'follow-up', 'research', 'other']);
    expect(folding.isDelegatedRow('follow-up')).toBe(true);
  });

  it('搜索时平铺，置顶的自成一行，都能直接找到', () => {
    const { folding, searching, rows } = mount([conversation('draft', true), conversation('lead'), conversation('research')]);
    expect(rows()).toEqual(['draft', 'lead']);
    expect(folding.delegatedGroupOf('lead')?.count).toBe(1);
    searching.value = true;
    expect(rows()).toEqual(['draft', 'lead', 'research']);
  });

  it('从通知进入被派对话时那一组自动展开，之后仍可收起', async () => {
    const { active, folding, rows } = mount([conversation('lead'), conversation('draft')]);
    active.value = 'draft';
    await Promise.resolve();
    expect(rows()).toEqual(['lead', 'draft']);
    folding.toggleDelegated('lead');
    expect(rows()).toEqual(['lead']);
  });

  it('主控排在默认显示的几行之后时，打开它派出的对话仍能看到那一组', async () => {
    const { active, folding } = mount(['1', '2', '3', '4', '5', '6', 'lead', 'draft'].map(id => conversation(id)));
    const collapsedRows = (): string[] => folding.withDelegated(getVisibleSidebarConversations(
      folding.rootConversations.value,
      { bypassCollapse: false, expanded: false, activeLeadId: folding.activeLeadId.value },
    )).map(item => item.conversation_id);
    expect(collapsedRows()).toEqual(['1', '2', '3', '4', '5']);
    active.value = 'draft';
    await Promise.resolve();
    expect(collapsedRows()).toEqual(['1', '2', '3', '4', '5', 'lead', 'draft']);
  });

  it('派它的对话删除后恢复成普通一行', () => {
    const { conversations, rows } = mount([conversation('lead'), conversation('draft')]);
    conversations.value = [conversation('draft')];
    expect(rows()).toEqual(['draft']);
  });

  it('收起时提示组内最需要处理的状态，展开后由各行自己显示', () => {
    useConversationActivityStore().replace({ conversations: (['running', 'awaiting_approval'] as const).map((state, index) => ({
      conversation_id: ['draft', 'research'][index]!, project_id: 'project',
      activity: {
        state, source: 'run_registry', run_id: `run-${index}`, run_status: 'running', reason: null,
        updated_at: 1, pause: null, pending_approval_count: index,
      },
    })) });
    const { folding } = mount(['lead', 'draft', 'research'].map(id => conversation(id)));
    expect(folding.delegatedGroupOf('lead')?.status?.status).toBe('awaiting-approval');
    folding.toggleDelegated('lead');
    expect(folding.delegatedGroupOf('lead')?.status).toBeNull();
  });
});

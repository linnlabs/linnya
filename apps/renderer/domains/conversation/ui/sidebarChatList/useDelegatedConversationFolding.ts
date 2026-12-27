import { computed, ref, watch, type ComputedRef } from 'vue';
import {
  foldDelegatedConversations,
  useConversationDelegationLinkStore,
} from '../../features/conversation-delegation-links';
import { useConversationRunStatus } from '../../features/conversation-activity';
import type { ConversationListItem } from '../../history/services/historyApiService';

/**
 * 侧栏里被派对话的折叠。`enabled` 为 false 时（搜索中、历史下拉）照旧平铺，保证按名称都能找到。
 */
export function useDelegatedConversationFolding(input: {
  readonly conversations: ComputedRef<ConversationListItem[]>;
  readonly enabled: ComputedRef<boolean>;
  readonly activeConversationId: ComputedRef<string | null>;
}) {
  const links = useConversationDelegationLinkStore();
  const runStatus = useConversationRunStatus();
  const expandedLeads = ref<ReadonlySet<string>>(new Set());

  const folded = computed(() => foldDelegatedConversations(
    input.conversations.value,
    input.enabled.value ? links.leadByConversation : new Map<string, string>(),
  ));

  /** 正打开的被派对话折在谁下面。从通知或工作台点进来时据此把那一组展开。 */
  const activeLeadId = computed(() => {
    for (const [leadId, delegated] of folded.value.delegatedByLead) {
      if (delegated.some(item => item.conversation_id === input.activeConversationId.value)) return leadId;
    }
    return null;
  });
  watch(activeLeadId, leadId => {
    if (leadId !== null) expandedLeads.value = new Set([...expandedLeads.value, leadId]);
  }, { immediate: true });

  function toggleDelegated(leadId: string): void {
    const next = new Set(expandedLeads.value);
    if (!next.delete(leadId)) next.add(leadId);
    expandedLeads.value = next;
  }

  function withDelegated(roots: readonly ConversationListItem[]): ConversationListItem[] {
    return roots.flatMap(root => (expandedLeads.value.has(root.conversation_id)
      ? [root, ...(folded.value.delegatedByLead.get(root.conversation_id) ?? [])]
      : [root]));
  }

  /** 这一行下面折了几段对话；没有则为 null。收起时带上其中最需要处理的一种状态，展开后由各行自己显示。 */
  function delegatedGroupOf(conversationId: string) {
    const delegated = folded.value.delegatedByLead.get(conversationId);
    if (!delegated) return null;
    const expanded = expandedLeads.value.has(conversationId);
    return {
      count: delegated.length,
      expanded,
      status: expanded ? null : runStatus.groupSummaryOf(delegated.map(item => item.conversation_id)),
    };
  }

  const delegatedIds = computed(() => new Set(
    [...folded.value.delegatedByLead.values()].flat().map(item => item.conversation_id),
  ));

  return {
    rootConversations: computed(() => folded.value.roots),
    activeLeadId,
    withDelegated,
    delegatedGroupOf,
    toggleDelegated,
    isDelegatedRow: (conversationId: string): boolean => delegatedIds.value.has(conversationId),
  };
}

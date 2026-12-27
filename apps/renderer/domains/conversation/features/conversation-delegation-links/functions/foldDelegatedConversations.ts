interface FoldableConversation {
  readonly conversation_id: string;
  readonly is_pinned?: boolean;
}

export interface FoldedConversations<T> {
  /** 仍然各占一行的对话，顺序不变。 */
  readonly roots: T[];
  /** 派它的对话 → 折在它下面的对话。只有真的折了东西的才在表里。 */
  readonly delegatedByLead: ReadonlyMap<string, readonly T[]>;
}

/**
 * 把被派对话折到派它的对话下面。下面两种照旧自成一行，避免找不到：
 * 派它的对话不在这份列表里（已删除、属于别的项目），以及用户自己置顶的。
 * 被派对话又派出去的，一并折到最外层那段下面，侧栏只缩进一级。
 */
export function foldDelegatedConversations<T extends FoldableConversation>(
  conversations: readonly T[],
  leadByConversation: ReadonlyMap<string, string>,
): FoldedConversations<T> {
  const byId = new Map(conversations.map(conversation => [conversation.conversation_id, conversation]));
  const roots: T[] = [];
  const delegatedByLead = new Map<string, T[]>();
  for (const conversation of conversations) {
    const root = findRoot(conversation, byId, leadByConversation);
    if (root === conversation) {
      roots.push(conversation);
      continue;
    }
    const delegated = delegatedByLead.get(root.conversation_id);
    if (delegated) delegated.push(conversation);
    else delegatedByLead.set(root.conversation_id, [conversation]);
  }
  return { roots, delegatedByLead };
}

function findRoot<T extends FoldableConversation>(
  conversation: T,
  byId: ReadonlyMap<string, T>,
  leadByConversation: ReadonlyMap<string, string>,
): T {
  if (conversation.is_pinned === true) return conversation;
  const leadId = leadByConversation.get(conversation.conversation_id);
  const lead = leadId === undefined ? undefined : byId.get(leadId);
  return lead ? findRoot(lead, byId, leadByConversation) : conversation;
}

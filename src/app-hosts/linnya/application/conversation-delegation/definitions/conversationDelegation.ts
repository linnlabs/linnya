import type { ConversationDelegation } from '@app/schemas/conversation-delegations';

/** 其他能力只需要知道“这段对话是谁派的、谁能替它拿主意”，不接触派单过程。 */
export interface ConversationDelegationReader {
  /** 被派对话的派活关系；普通对话为 null。 */
  findByConversation(conversationId: string): ConversationDelegation | null;
  /** 主控直接派出的全部对话，新的在前。 */
  listByLead(leadConversationId: string): readonly ConversationDelegation[];
  /**
   * 主控现在还能不能处理被派对话交上来的事。对话已删除、所用 Agent 停用或没有可用模型时为 false；
   * 用户只是停掉了主控这一轮仍为 true，事情留到用户下次和它说话时处理。
   */
  isLeadReachable(delegation: ConversationDelegation): boolean;
}

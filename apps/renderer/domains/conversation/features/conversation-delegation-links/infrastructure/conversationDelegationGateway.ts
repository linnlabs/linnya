import { ConversationDelegationLinkListSchema, type ConversationDelegationLinkList } from '@app/schemas/conversation-delegations';
import { apiFetch, getApiBaseUrl } from '@shared/services/aiService/common';

export async function readConversationDelegationLinks(): Promise<ConversationDelegationLinkList> {
  const response = await apiFetch(`${await getApiBaseUrl()}/api/v1/conversation/delegations`);
  if (!response.ok) throw new Error(`HTTP ${response.status}: conversation delegations`);
  return ConversationDelegationLinkListSchema.parse(await response.json());
}

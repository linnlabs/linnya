import type { BaseMessage } from '../../../types';

export interface ConversationInformationProjectionInput {
  readonly createdAt: number;
  readonly messages: readonly { readonly type: BaseMessage['type']; readonly metadata?: BaseMessage['metadata'] }[];
  readonly persistedUserMessageCount?: number;
}

export interface ConversationInformationPresentation {
  readonly createdAt: number;
  readonly userMessageCount: number;
}

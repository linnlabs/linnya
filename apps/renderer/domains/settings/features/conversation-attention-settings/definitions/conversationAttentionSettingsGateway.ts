import type {
  ConversationAttentionSettings,
  ConversationAttentionSettingsSetRequest,
} from '@app/schemas/conversation-attention';

export type ConversationAttentionSettingsLoadState = 'idle' | 'loading' | 'ready' | 'unavailable';
export type ConversationAttentionSettingsSaveState = 'idle' | 'saving' | 'saved' | 'failed';

export interface ConversationAttentionSettingsGateway {
  read(): Promise<ConversationAttentionSettings>;
  update(request: ConversationAttentionSettingsSetRequest): Promise<ConversationAttentionSettings>;
}

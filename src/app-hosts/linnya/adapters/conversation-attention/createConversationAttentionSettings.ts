import {
  CONVERSATION_ATTENTION_ENABLED_DEFAULT,
  ConversationAttentionSettingsSchema,
} from '@app/schemas/conversation-attention';
import type { ConversationAttentionSettingsPort } from '../../application/conversation-attention';
import { createProfileSettingsFile } from '../profile-settings/createProfileSettingsFile';

export function createConversationAttentionSettings(file: string): ConversationAttentionSettingsPort {
  return createProfileSettingsFile({
    file,
    schema: ConversationAttentionSettingsSchema,
    defaults: { enabled: CONVERSATION_ATTENTION_ENABLED_DEFAULT },
  });
}

import { ConversationAttentionSettingsSchema } from '@app/schemas/conversation-attention';
import type { ConversationAttentionSettingsGateway } from '../definitions/conversationAttentionSettingsGateway';

export const conversationAttentionSettingsGateway: ConversationAttentionSettingsGateway = {
  async read() {
    const api = window.electronAPI?.conversationAttention;
    if (!api) throw new Error('Conversation attention settings IPC is unavailable');
    return ConversationAttentionSettingsSchema.parse(await api.getSettings());
  },
  async update(request) {
    const api = window.electronAPI?.conversationAttention;
    if (!api) throw new Error('Conversation attention settings IPC is unavailable');
    return ConversationAttentionSettingsSchema.parse(await api.setSettings(request));
  },
};

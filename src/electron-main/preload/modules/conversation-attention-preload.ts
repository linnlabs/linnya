import type { IpcRenderer } from 'electron';
import {
  CONVERSATION_ATTENTION_NOTIFY_CHANNEL,
  CONVERSATION_ATTENTION_SETTINGS_GET_CHANNEL,
  CONVERSATION_ATTENTION_SETTINGS_SET_CHANNEL,
  CONVERSATION_ATTENTION_VISIBILITY_REPORT_CHANNEL,
  type ConversationAttentionNotification,
  type ConversationAttentionSettingsSetRequest,
  type ConversationAttentionVisibilityReport,
} from '@app/schemas/conversation-attention';

export function buildConversationAttentionPreloadApi(ipc: IpcRenderer) {
  return {
    /** `open` 为 true 是用户点了系统通知，要打开对话；false 是窗口在前台（看着别处）时的应用内提示。 */
    onNotify(listener: (notification: ConversationAttentionNotification, open: boolean) => void): () => void {
      const receive = (_event: unknown, notification: ConversationAttentionNotification, open?: boolean) => listener(notification, open === true);
      ipc.on(CONVERSATION_ATTENTION_NOTIFY_CHANNEL, receive);
      return () => { ipc.removeListener(CONVERSATION_ATTENTION_NOTIFY_CHANNEL, receive); };
    },
    getSettings: (): Promise<unknown> => ipc.invoke(CONVERSATION_ATTENTION_SETTINGS_GET_CHANNEL),
    setSettings: (request: ConversationAttentionSettingsSetRequest): Promise<unknown> => (
      ipc.invoke(CONVERSATION_ATTENTION_SETTINGS_SET_CHANNEL, request)
    ),
    reportVisibility: (report: ConversationAttentionVisibilityReport): Promise<unknown> => (
      ipc.invoke(CONVERSATION_ATTENTION_VISIBILITY_REPORT_CHANNEL, report)
    ),
  };
}

import { z } from 'zod';
import { ConversationAttentionNotificationSchema } from '@app/schemas/conversation-attention';
import type { AppServerRpcHandlerRegistry, AppServerRpcPeer } from '../../app-server-rpc';

// 清单可跨项目、由外部终端发起，没有可导航的对话。只扩展 Desktop 投递合同，不伪造对话事件。
const DesktopAttentionSchema = z.union([
  ConversationAttentionNotificationSchema,
  z.object({ kind: z.literal('workbench_batch'), count: z.number().int().positive() }).strict(),
]);
export type DesktopAttention = z.infer<typeof DesktopAttentionSchema>;

const NOTIFY_METHOD = 'desktop.conversation_attention.notify';
export type NotifyConversationAttention = (notification: DesktopAttention) => void | Promise<void>;

export function createConversationAttentionNotificationClient(rpc: Pick<AppServerRpcPeer, 'request'>) {
  return async (notification: DesktopAttention): Promise<void> => {
    const result = await rpc.request(NOTIFY_METHOD, DesktopAttentionSchema.parse(notification));
    z.null().parse(result);
  };
}

export function createConversationAttentionNotificationHandlers(notify: NotifyConversationAttention): AppServerRpcHandlerRegistry {
  return new Map([[NOTIFY_METHOD, async payload => {
    await notify(DesktopAttentionSchema.parse(payload));
    return null;
  }]]);
}

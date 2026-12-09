import { invokeRendererPluginIpc } from '@plugin/renderer/pluginIpcClient';
import { onRendererPluginPush } from '@plugin/renderer/pluginPushClient';
import { z } from 'zod';
import {
  agentReviewChannel,
  agentReviewChanged,
  agentReviewChangedSchema,
  type BaseAgentReviewPort,
  agentReviewMessage,
  baseAgentGroupsSchema,
} from '../../../../shared/features/agentReview/messages';
import { basePluginMeta } from '../../../../shared/manifest/basePlugin';

async function invoke(msg: z.infer<typeof agentReviewMessage>) {
  const reply = await invokeRendererPluginIpc<unknown>(basePluginMeta.id, agentReviewChannel, msg);
  if (!reply.success) throw new Error(reply.error);
  return reply.data;
}

export const agentReviewTransport: BaseAgentReviewPort = {
  async list(containerId: string) {
    return baseAgentGroupsSchema.parse(await invoke({ op: 'list', containerId }));
  },
  async update(msg: Exclude<z.infer<typeof agentReviewMessage>, { op: 'list' }>) {
    return z.boolean().parse(await invoke(msg));
  },
  subscribe(containerId: string, receive: () => void) {
    return onRendererPluginPush(basePluginMeta.id, agentReviewChanged, raw => {
      if (agentReviewChangedSchema.parse(raw).containerId === containerId) receive();
    });
  },
};

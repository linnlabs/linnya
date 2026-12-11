import { invokeRendererPluginIpc } from '@plugin/renderer/pluginIpcClient';
import { onRendererPluginPush } from '@plugin/renderer/pluginPushClient';
import { z } from 'zod';
import {
  agentReviewChannel,
  agentReviewChanged,
  agentReviewChangedSchema,
  type BaseAgentReviewPort,
  agentReviewMessage,
  baseAgentGroupSummariesSchema,
  baseAgentRecordsSchema,
} from '../../../../shared/features/agentReview/messages';
import { orderedRowIdsSchema, rowInvoke } from '../../../../shared/features/rowWindow/messages';
import { basePluginMeta } from '../../../../shared/manifest/basePlugin';

async function invoke(msg: z.infer<typeof agentReviewMessage>) {
  const reply = await invokeRendererPluginIpc<unknown>(basePluginMeta.id, agentReviewChannel, msg);
  if (!reply.success) throw new Error(reply.error);
  return reply.data;
}

export const agentReviewTransport: BaseAgentReviewPort = {
  async orderRows(request, rowIds, groups) {
    const reply = await invokeRendererPluginIpc<unknown>(basePluginMeta.id, rowInvoke, {
      op: 'orderRows',
      request,
      rowIds,
      groups,
    });
    if (!reply.success) throw new Error(reply.error);
    return orderedRowIdsSchema.parse(reply.data);
  },
  async list(containerId: string) {
    return baseAgentGroupSummariesSchema.parse(await invoke({ op: 'list', containerId }));
  },
  async page(containerId, groupId, offset) {
    return baseAgentRecordsSchema.parse(await invoke({ op: 'page', containerId, groupId, offset }));
  },
  async rows(containerId, groupId, rowIds) {
    return baseAgentRecordsSchema.parse(await invoke({ op: 'rows', containerId, groupId, rowIds: [...rowIds] }));
  },
  async update(msg) {
    return z.boolean().parse(await invoke(msg));
  },
  subscribe(containerId: string, receive: () => void) {
    return onRendererPluginPush(basePluginMeta.id, agentReviewChanged, raw => {
      if (agentReviewChangedSchema.parse(raw).containerId === containerId) receive();
    });
  },
};

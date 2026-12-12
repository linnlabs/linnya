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
  baseAgentReviewPageSchema,
} from '../../../../shared/features/agentReview/messages';
import { basePluginMeta } from '../../../../shared/manifest/basePlugin';

async function invoke(msg: z.infer<typeof agentReviewMessage>) {
  const reply = await invokeRendererPluginIpc<unknown>(basePluginMeta.id, agentReviewChannel, msg);
  if (!reply.success) throw new Error(reply.error);
  return reply.data;
}

export const agentReviewTransport: BaseAgentReviewPort = {
  async list(containerId: string) {
    return baseAgentGroupSummariesSchema.parse(await invoke({ op: 'list', containerId }));
  },
  async page(containerId, groupId, offset, view) {
    const query = view?.query
      ? {
          sorts: [...view.query.sorts],
          filter: view.query.filter,
          asOf: view.query.asOf,
          groupDateUnit: view.query.groupDateUnit,
        }
      : undefined;
    const groups = view?.groups && { columnId: view.groups.columnId, keys: [...view.groups.keys] };
    return baseAgentReviewPageSchema.parse(await invoke({
      op: 'page', containerId, groupId, offset, query, groups,
    }));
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

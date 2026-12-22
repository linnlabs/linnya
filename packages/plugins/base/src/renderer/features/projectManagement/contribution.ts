import { z } from 'zod';
import type { ProjectOverviewPageContribution } from '@plugin/renderer/pluginContribution';
import { invokeRendererPluginIpc } from '@plugin/renderer/pluginIpcClient';
import { onRendererPluginPush } from '@plugin/renderer/pluginPushClient';
import { subscribeWorkspaceMutations } from '@plugin/renderer/workspaceRuntime';
import {
  managementChannel,
  managementChanged,
} from '../../../shared/features/projectManagement/messages';
import { baseText } from '../localization/messages';
import { basePluginMeta } from '../../../shared/manifest/basePlugin';
async function invoke(payload: unknown) {
  const response = await invokeRendererPluginIpc<unknown>(
    basePluginMeta.id,
    managementChannel,
    payload
  );
  if (!response.success) throw new Error(response.error);
  return response.data;
}
export function observeProject(projectId: string, refresh: () => void) {
  const subscriptionId = crypto.randomUUID();
  let closed = false;
  const off = onRendererPluginPush(basePluginMeta.id, managementChanged, msg => {
    if (
      typeof msg === 'object' &&
      msg &&
      'subscriptionId' in msg &&
      msg.subscriptionId === subscriptionId
    )
      refresh();
  });
  const workspace = subscribeWorkspaceMutations(event => {
    // 项目管理页不显示评论，评论改动不用重读整页。
    if (event.type === 'workspace.comments.updated') return;
    if (
      ('projectId' in event && event.projectId === projectId) ||
      (event.type === 'workspace.node.transferred' &&
        [event.sourceProjectId, event.targetProjectId].includes(projectId))
    )
      refresh();
  });
  const registered = invoke({ op: 'watch', projectId, subscriptionId });
  void registered
    .then(() => {
      if (!closed) refresh();
    })
    .catch(console.error);
  return () => {
    closed = true;
    off();
    workspace();
    void registered
      .then(() => invoke({ op: 'unwatch', projectId, subscriptionId }))
      .catch(console.error);
  };
}
export const managementContribution: ProjectOverviewPageContribution = {
  id: 'management',
  title: baseText('base.management.title'),
  async load() {
    return (await import('./ProjectManagement.vue')).default;
  },
  count: {
    subscribe: observeProject,
    async read(projectId, signal) {
      const total = await invoke({ op: 'count', projectId });
      signal.throwIfAborted();
      return z.int().nonnegative().parse(total);
    },
  },
};

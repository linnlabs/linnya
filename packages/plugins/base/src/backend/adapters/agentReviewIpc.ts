import { broadcastRendererPluginMessage } from '@plugin/backend/pluginRendererPush';
import { readBackendPluginRendererContext } from '@plugin/backend/pluginIpcRuntime';
import { assertPluginRuntimeEnabled } from '@plugin/backend/pluginRuntime';
import { Logger } from '@plugin/backend/workspaceRuntime';
import { createWorkspaceWriteTransaction } from '@plugin/backend/workspaceWriteTransaction';
import { agentReviewChanged, agentReviewMessage } from '../../shared/features/agentReview/messages';
import { basePluginMeta } from '../../shared/manifest/basePlugin';
import { agentReviewRepository, markReviewViewed } from '../features/agentReview';
import { requireBaseProject } from '../features/baseDocument/content';
import { workspaceDatabase } from './baseHost';

import { createBaseRows, type BaseRowsFor } from '../features/rowWindow/runtime';

const logger = new Logger('BaseAgentReview');

export function handleAgentReview(
  manager: unknown, event: unknown, payload: unknown, rowsFor: BaseRowsFor = createBaseRows()
) {
  const msg = agentReviewMessage.parse(payload);
  assertPluginRuntimeEnabled({
    pluginId: basePluginMeta.id,
    pluginName: basePluginMeta.name,
    action: '审阅 Agent 改动',
  });
  readBackendPluginRendererContext(event)?.signal.throwIfAborted();
  const db = workspaceDatabase(manager);
  const { containerId } = msg;
  const project = requireBaseProject(db, containerId);
  const groups = agentReviewRepository(db, containerId);
  if (msg.op === 'list') return groups.summaries();
  if (msg.op === 'page') {
    const { query } = msg;
    return db.transaction(() => groups.page(msg.groupId, msg.offset, query && (rowIds =>
      rowsFor(db, project).source.orderRows({ containerId, ...query }, rowIds, msg.groups)
    ))).deferred();
  }
  if (msg.op === 'rows') return groups.readRecords(msg.groupId, msg.rowIds);
  const result = createWorkspaceWriteTransaction(db, () => {
    if (msg.op === 'finish') {
      const group = groups.header(msg.groupId);
      if (!group) return 'unchanged';
      if (group.version !== msg.version) return 'new_writes';
      groups.remove(group.id);
      return 'changed';
    }
    const group = groups.find(msg.groupId, [msg.rowId]);
    if (!group) return 'unchanged';
    const viewed = markReviewViewed(group, msg);
    if (!viewed) return 'unchanged';
    groups.saveRecords(group.id, viewed.records, [msg.rowId]);
    return 'changed';
  })();
  if (result === 'changed') {
    try {
      broadcastRendererPluginMessage(basePluginMeta.id, agentReviewChanged, { containerId });
    } catch (error) {
      logger.error('审阅状态已提交，窗口通知投递失败', { containerId, error: String(error) });
    }
  }
  return result !== 'new_writes';
}

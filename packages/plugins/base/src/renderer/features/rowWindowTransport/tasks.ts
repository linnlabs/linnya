import { invokeRendererPluginIpc } from '@plugin/renderer/pluginIpcClient';
import type { BaseGridTaskPort } from '../../../shared/definitions/tasks';
import { taskInvoke, taskReply } from '../../../shared/features/tasks/messages';
import { basePluginMeta } from '../../../shared/manifest/basePlugin';

export function createTaskPort(): BaseGridTaskPort {
  const pending = new Map<string, string>();
  return {
    getRowState: row => row.task ?? null,
    async executeAction({ containerId: table, rowId, version: revision, action, note }) {
      const intent = JSON.stringify([table, rowId, revision, action, note]);
      const key = pending.get(intent) ?? crypto.randomUUID();
      pending.set(intent, key);
      const reply = await invokeRendererPluginIpc<unknown>(basePluginMeta.id, taskInvoke, {
        table,
        rowId,
        revision,
        action,
        key,
        ...(note ? { note } : {}),
      });
      if (!reply.success) {
        // 送达未知时同一次点击的重试必须携带原键，后端可重放已提交回执。
        if (reply.failureKind !== 'delivery_unknown') pending.delete(intent);
        throw new Error(reply.userMessage?.fallback ?? reply.error);
      }
      const result = taskReply.parse(reply.data);
      pending.delete(intent);
      return result.ok ? { ok: true, version: result.result.version } : result;
    },
  };
}

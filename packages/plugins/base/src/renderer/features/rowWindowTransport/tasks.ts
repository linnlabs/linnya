import {
  invokeRendererPluginIpc,
  invokeRendererPluginClaimRevocation,
} from '@plugin/renderer/pluginIpcClient';
import type { BaseRowWindow } from '../../../shared/definitions/rowWindow';
import type { BaseGridTaskRowState, BaseGridTaskPort } from '../../../shared/definitions/tasks';
import { taskInvoke, taskReply } from '../../../shared/features/tasks/messages';
import { basePluginMeta } from '../../../shared/manifest/basePlugin';

export function createTaskPort(maxRows: number, projectId?: string) {
  // 网格会复制行并合并后到的列。协作状态按行身份和版本读取，与单元格缓存共用容量上限。
  const states = new Map<string, { version: number; task: BaseGridTaskRowState }>();
  function accept(page: BaseRowWindow) {
    for (const row of page.rows) {
      if (!row.task || (states.get(row.rowId)?.version ?? -1) > row.version) continue;
      states.delete(row.rowId);
      states.set(row.rowId, { version: row.version, task: row.task });
    }
    while (states.size > maxRows) {
      const oldest = states.keys().next();
      if (oldest.done) break;
      states.delete(oldest.value);
    }
    return page;
  }
  const pending = new Map<string, string>();
  const port: BaseGridTaskPort = {
    getRowState(row) {
      const saved = states.get(row.rowId);
      return row.task ?? (saved?.version === row.version ? saved.task : null);
    },
    async executeAction({ containerId: table, rowId, version: revision, action, note }) {
      const intent = JSON.stringify([table, rowId, revision, action, note]);
      const key = pending.get(intent) ?? crypto.randomUUID();
      pending.set(intent, key);
      const payload = {
        table,
        rowId,
        revision,
        action,
        key,
        ...(note ? { note } : {}),
      };
      const reply =
        action === 'reclaim' && projectId
          ? await invokeRendererPluginClaimRevocation<unknown>(
              basePluginMeta.id,
              taskInvoke,
              { projectId, id: rowId, expectedRevision: revision },
              payload
            )
          : await invokeRendererPluginIpc<unknown>(basePluginMeta.id, taskInvoke, payload);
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
  return { port, accept };
}

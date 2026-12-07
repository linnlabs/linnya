import { readBackendPluginRendererContext } from '@plugin/backend/pluginIpcRuntime';
import { assertPluginRuntimeEnabled } from '@plugin/backend/pluginRuntime';
import { commitExportArtifact } from '@plugin/backend/exportArtifact';
import { broadcastRendererPluginMessage } from '@plugin/backend/pluginRendererPush';
import { csvMessage, csvProgress } from '../../shared/features/csv/messages';
import { basePluginMeta } from '../../shared/manifest/basePlugin';
import type { BaseRowsFor } from '../features/rowWindow/runtime';
import { exportCsv } from '../features/csv/exportView';
import { importCsv, previewCsv } from '../features/csv/importView';
import { requireBaseProject } from '../features/baseDocument/content';
import type { PluginSqliteDatabasePort } from '@plugin/backend/toolRuntime';
export function csvIpc(rowsFor: BaseRowsFor) {
  const active = new Map<string, AbortController>();
  return {
    close() {
      for (const job of active.values()) job.abort();
    },
    async handle(db: PluginSqliteDatabasePort, event: unknown, payload: unknown) {
      assertPluginRuntimeEnabled({
        pluginId: basePluginMeta.id,
        pluginName: basePluginMeta.name,
        action: '导入或导出 CSV',
      });
      const msg = csvMessage.parse(payload);
      const project = requireBaseProject(db, msg.containerId),
        runtime = rowsFor(db, project);
      const ctx = readBackendPluginRendererContext(event);
      ctx?.signal.throwIfAborted();
      if (msg.op === 'preview')
        return previewCsv(
          db,
          project,
          runtime,
          msg.containerId,
          msg.text,
          msg.fields,
          msg.createTypes
        );
      if (msg.op === 'export') {
        const { text, count, unresolvedAssetIds } = await exportCsv(
          db,
          runtime,
          msg.containerId,
          msg.viewId
        );
        const file = await commitExportArtifact({
          pluginId: basePluginMeta.id,
          targetToken: msg.targetToken,
          extension: 'csv',
          mediaType: 'text/csv',
          bytes: new TextEncoder().encode(text),
        });
        return { count, ...file, unresolvedAssetIds };
      }
      const key = JSON.stringify([ctx?.rendererSessionId, msg.containerId, msg.key]);
      if (msg.op === 'cancel') {
        active.get(key)?.abort();
        return null;
      }
      if (active.has(key)) throw new Error('该文件正在导入。');
      const controller = new AbortController();
      active.set(key, controller);
      try {
        return await importCsv(
          db,
          project,
          runtime,
          msg,
          ctx ? AbortSignal.any([ctx.signal, controller.signal]) : controller.signal,
          undefined,
          committed =>
            broadcastRendererPluginMessage(basePluginMeta.id, csvProgress, {
              key: msg.key,
              committed,
            })
        );
      } finally {
        active.delete(key);
      }
    },
  };
}

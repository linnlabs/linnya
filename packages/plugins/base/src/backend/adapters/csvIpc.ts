import { readBackendPluginRendererContext } from '@plugin/backend/pluginIpcRuntime';
import { assertPluginRuntimeEnabled } from '@plugin/backend/pluginRuntime';
import { commitExportArtifactStream } from '@plugin/backend/exportArtifact';
import { broadcastRendererPluginMessage } from '@plugin/backend/pluginRendererPush';
import { errorToString } from '@linnya/foundation';
import { setImmediate } from 'node:timers/promises';
import type { z } from 'zod';
import { csvMessage, csvProgress, type csvTransferStatus } from '../../shared/features/csv/messages';
import { basePluginMeta } from '../../shared/manifest/basePlugin';
import type { BaseRowsFor } from '../features/rowWindow/runtime';
import { openCsvExport } from '../features/csv/exportView';
import { importCsv, previewCsv } from '../features/csv/importView';
import { requireBaseProject } from '../features/baseDocument/content';
import type { PluginSqliteDatabasePort } from '@plugin/backend/toolRuntime';

type Transfer = { controller: AbortController; status: z.infer<typeof csvTransferStatus>; release: () => void };

export function csvIpc(rowsFor: BaseRowsFor) {
  const jobs = new Map<string, Transfer>();
  return {
    close() {
      for (const job of jobs.values()) job.release();
      jobs.clear();
    },
    async handle(db: PluginSqliteDatabasePort, event: unknown, payload: unknown) {
      assertPluginRuntimeEnabled({
        pluginId: basePluginMeta.id,
        pluginName: basePluginMeta.name,
        action: '导入或导出 CSV',
      });
      const msg = csvMessage.parse(payload);
      const project = requireBaseProject(db, msg.containerId);
      const ctx = readBackendPluginRendererContext(event);
      ctx?.signal.throwIfAborted();
      if (msg.op === 'preview') {
        return previewCsv(db, project, rowsFor(db, project), msg.containerId, msg.text, {
          match: msg.match,
          fields: msg.fields,
          createTypes: msg.createTypes,
          percentPlain: msg.percentPlain,
        });
      }
      const key = JSON.stringify([ctx?.rendererSessionId, msg.containerId, msg.key]);
      const previous = jobs.get(key);
      if (msg.op !== 'import' && msg.op !== 'export') {
        if (msg.op === 'status') return previous?.status ?? { state: 'failed', message: '未找到此次 CSV 操作。' };
        if (msg.op === 'cancel') previous?.controller.abort();
        if (msg.op === 'release') previous?.release();
        return null;
      }
      if (previous) return null;
      const controller = new AbortController();
      const session = ctx?.sessionSignal ?? ctx?.signal;
      const release = () => {
        controller.abort();
        session?.removeEventListener('abort', release);
        jobs.delete(key);
      };
      const transfer: Transfer = { controller, status: { state: 'running' }, release };
      jobs.set(key, transfer);
      session?.addEventListener('abort', release, { once: true });
      // 先回执接纳，再异步执行。调用方以同一操作键查询状态，结果不会因为一次等待超时而丢失。
      void (async () => {
        try {
          await setImmediate();
          controller.signal.throwIfAborted();
          const runtime = rowsFor(db, project);
          if (msg.op === 'import') {
            const result = await importCsv(db, project, runtime, msg, controller.signal, undefined, committed =>
              broadcastRendererPluginMessage(basePluginMeta.id, csvProgress, { key: msg.key, committed }));
            transfer.status = { state: 'finished', result };
          } else {
            const csv = openCsvExport(db, runtime, msg.containerId, msg.viewId, controller.signal);
            controller.signal.throwIfAborted();
            const file = await commitExportArtifactStream({
              pluginId: basePluginMeta.id,
              targetToken: msg.targetToken,
              extension: 'csv',
              mediaType: 'text/csv',
              chunks: csv.chunks,
              signal: controller.signal,
            });
            transfer.status = { state: 'finished', result: { count: csv.count, ...file, unresolvedAssetIds: csv.unresolvedAssetIds } };
          }
        } catch (error) {
          transfer.status = { state: 'failed', message: errorToString(error) };
        }
      })();
      return null;
    },
  };
}

import { readBackendPluginRendererContext } from '@plugin/backend/pluginIpcRuntime';
import { assertPluginRuntimeEnabled } from '@plugin/backend/pluginRuntime';
import type { PluginSqliteDatabasePort } from '@plugin/backend/toolRuntime';
import { ingestMessageSchema } from '../../shared/features/ingest/messages';
import { basePluginMeta } from '../../shared/manifest/basePlugin';
import { requireBaseProject } from '../features/baseDocument/content';
import {
  enableIngestRule,
  listIngestBatchReceipts,
  listIngestRules,
  pauseIngestRule,
  pauseIngestSource,
  unbindIngestSource,
} from '../features/ingest';
import { InputFailure } from '../features/recordWrites/inputFailure';

export function handleIngestRequest(
  db: PluginSqliteDatabasePort,
  event: unknown,
  payload: unknown
) {
  assertPluginRuntimeEnabled({
    pluginId: basePluginMeta.id,
    pluginName: basePluginMeta.name,
    action: '管理数据接入',
  });
  readBackendPluginRendererContext(event)?.signal.throwIfAborted();
  const msg = ingestMessageSchema.parse(payload);
  const projectId = requireBaseProject(db, msg.containerId);
  try {
    switch (msg.op) {
      case 'listRules':
        return {
          ok: true as const,
          result: listIngestRules(db, projectId, msg.containerId, {
            sourceId: msg.sourceId,
            includeUnbound: msg.includeUnbound,
          }),
        };
      case 'listBatches':
        return {
          ok: true as const,
          result: listIngestBatchReceipts(db, projectId, msg.containerId, {
            sourceId: msg.sourceId,
            ruleKey: msg.ruleKey,
            limit: msg.limit,
          }),
        };
      case 'enableRule':
        return {
          ok: true as const,
          result: enableIngestRule(db, projectId, msg.containerId, msg.ruleKey),
        };
      case 'pauseRule':
        return {
          ok: true as const,
          result: pauseIngestRule(db, projectId, msg.containerId, msg.ruleKey),
        };
      case 'pauseSource':
        return {
          ok: true as const,
          result: pauseIngestSource(db, projectId, msg.containerId, msg.sourceId),
        };
      case 'unbindSource':
        return {
          ok: true as const,
          result: unbindIngestSource(db, projectId, msg.containerId, msg.sourceId),
        };
    }
  } catch (error) {
    if (error instanceof InputFailure) {
      return { ok: false as const, code: error.code, message: error.message };
    }
    throw error;
  }
}

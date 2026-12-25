import { readBackendPluginRendererContext } from '@plugin/backend/pluginIpcRuntime';
import { assertPluginRuntimeEnabled } from '@plugin/backend/pluginRuntime';
import type { PluginSqliteDatabasePort } from '@plugin/backend/toolRuntime';
import { Logger, publishWorkspaceDocumentUpdated } from '@plugin/backend/workspaceRuntime';
import { ingestMessageSchema } from '../../shared/features/ingest/messages';
import { baseFileType, basePluginMeta } from '../../shared/manifest/basePlugin';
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

const logger = new Logger('BaseIngest');

function notifyLayoutChanged(projectId: string, documentId: string): void {
  try {
    publishWorkspaceDocumentUpdated({
      projectId,
      documentId,
      nodeType: baseFileType.nodeType,
      mutationKind: 'incremental',
    });
  } catch (error) {
    logger.error('数据接入状态已更新，文档更新通知失败', {
      documentId,
      error: String(error),
    });
  }
}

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
      case 'enableRule': {
        const result = enableIngestRule(db, projectId, msg.containerId, msg.ruleKey);
        notifyLayoutChanged(projectId, msg.containerId);
        return { ok: true as const, result };
      }
      case 'pauseRule': {
        const result = pauseIngestRule(db, projectId, msg.containerId, msg.ruleKey);
        notifyLayoutChanged(projectId, msg.containerId);
        return { ok: true as const, result };
      }
      case 'pauseSource': {
        const result = pauseIngestSource(db, projectId, msg.containerId, msg.sourceId);
        notifyLayoutChanged(projectId, msg.containerId);
        return { ok: true as const, result };
      }
      case 'unbindSource': {
        const result = unbindIngestSource(db, projectId, msg.containerId, msg.sourceId);
        notifyLayoutChanged(projectId, msg.containerId);
        return { ok: true as const, result };
      }
    }
  } catch (error) {
    if (error instanceof InputFailure) {
      return { ok: false as const, code: error.code, message: error.message };
    }
    throw error;
  }
}

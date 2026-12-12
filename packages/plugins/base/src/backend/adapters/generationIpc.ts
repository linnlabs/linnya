import { assertPluginRuntimeEnabled } from '@plugin/backend/pluginRuntime';
import { readBackendPluginRendererContext } from '@plugin/backend/pluginIpcRuntime';
import type { PluginSqliteDatabasePort } from '@plugin/backend/toolRuntime';
import { generationMessage } from '../../shared/features/generation/messages';
import { basePluginMeta } from '../../shared/manifest/basePlugin';
import { readLayout, requireBaseProject } from '../features/baseDocument/content';
import { findAvailableColumnName } from '../features/columnManagement/manageColumns';
import type { generationBatches } from '../features/generation/batches';
import { configureGeneration, listReferenceImageFields } from '../features/generation/settings';
import { readStale } from '../features/generation/selection';
import type { BaseRowsFor } from '../features/rowWindow/runtime';
export async function handleGeneration(
  db: PluginSqliteDatabasePort,
  rowsFor: BaseRowsFor,
  batches: ReturnType<typeof generationBatches>,
  event: unknown,
  payload: unknown
) {
  assertPluginRuntimeEnabled({
    pluginId: basePluginMeta.id,
    pluginName: basePluginMeta.name,
    action: '管理生成列',
  });
  const msg = generationMessage.parse(payload);
  const project = requireBaseProject(db, msg.containerId);
  if (msg.op === 'listRecoverable') return batches.listRecoverable(db, msg.containerId);
  if (msg.op === 'suggestColumnName')
    return findAvailableColumnName(db, project, msg.containerId, msg.candidates);
  if (msg.op === 'listReferenceImageFields') {
    const reference = readLayout(db, msg.containerId).columns.find(c => c.columnId === msg.columnId);
    return listReferenceImageFields(db, project, reference);
  }
  if (msg.op === 'configure')
    return configureGeneration(
      db,
      project,
      msg,
      readBackendPluginRendererContext(event)?.recordDocumentChange
    );
  if (msg.op === 'submit' || msg.op === 'stale' || msg.op === 'staleRows') {
    const port = rowsFor(db, project).access.records;
    return msg.op === 'submit'
      ? batches.start(db, project, port, event, msg)
      : readStale(db, project, port, msg);
  }
  return batches.control(db, event, msg);
}

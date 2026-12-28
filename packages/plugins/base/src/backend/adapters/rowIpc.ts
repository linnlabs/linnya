import { createLinkedRow } from '../features/rowWindow/createLinkedRow';
import { setColumnValues } from '../features/gridOperations/setColumnValues';
import { duplicateRow } from '../features/gridOperations/duplicateRow';
import { taskBindings } from '../features/tasks/functions/resolveTaskBindings';
import { adoptTableImage } from '../features/imageAssets/tableImages';
import type { csvIpc } from './csvIpc';
import { csvChannel } from '../../shared/features/csv/messages';
import {
  managementChannel,
  managementChanged,
  managementRequest,
} from '../../shared/features/projectManagement/messages';
import {
  readManagementWindow,
  readManagementTables,
} from '../features/projectManagement/taskWindow';
import { projectManagement } from '../features/projectManagement/overview';
import { broadcastRendererPluginMessage } from '@plugin/backend/pluginRendererPush';
import {
  listProjectAgents,
  listProjectImages,
  readProjectImageThumbnail,
} from '@plugin/backend/projectReadRuntime';
import { editLayout } from '../features/baseDocument/editLayout';
import { moveBoardCard } from '../features/gridOperations/moveBoardCard';
import { generationChannel } from '../../shared/features/generation/messages';
import type { generationBatches } from '../features/generation/batches';
import { handleGeneration } from './generationIpc';
import { relationCandidates, relationTables } from '../features/rowWindow/relationCandidates';
import { taskInvoke } from '../../shared/features/tasks/messages';
import { handleTaskRequest } from './taskIpc';
import type { createRowSubscriptions } from './rowSubscriptions';
import { runRendererFieldWork } from '@plugin/backend/semanticFields';
import { columnMessage, isColumnFieldWork } from '../../shared/features/columnManagement/messages';
import { executeColumnMessage } from '../features/columnManagement/executeMessage';
import { z } from 'zod';
import { readBackendPluginRendererContext } from '@plugin/backend/pluginIpcRuntime';
import { gridMessageSchema } from '../../shared/features/gridOperations/messages';
import { editGridRows } from '../features/gridOperations/rowEdits';
import { pasteCells, pasteCellChunks } from '../features/gridOperations/paste';
import { saveGridView } from '../features/gridOperations/saveGridView';
import type { BackendPluginIpcContribution } from '@plugin/backend/pluginContribution';
import { assertPluginRuntimeEnabled } from '@plugin/backend/pluginRuntime';
import { basePluginMeta } from '../../shared/manifest/basePlugin';
import { rowInvoke, rowMessageSchema } from '../../shared/features/rowWindow/messages';
import type { BaseRowsFor } from '../features/rowWindow/runtime';
import { requireBaseProject } from '../features/baseDocument/content';
import { readLayoutWithSources } from '../features/ingest';
import { workspaceDatabase } from './baseHost';
import { agentReviewChannel } from '../../shared/features/agentReview/messages';
import { handleAgentReview } from './agentReviewIpc';
import { ingestChannel } from '../../shared/features/ingest/messages';
import { handleIngestRequest } from './ingestIpc';

const messageSchema = z.union([rowMessageSchema, gridMessageSchema, columnMessage]);
function handleRowRequest(
  manager: unknown,
  rowsFor: BaseRowsFor,
  subscriptions: ReturnType<typeof createRowSubscriptions>,
  event: unknown,
  payload: unknown
) {
  const context = readBackendPluginRendererContext(event);
  const msg = messageSchema.parse(payload);
  if (msg.op === 'unwatch') {
    subscriptions.release(msg.request.subscriptionId, context);
    return null;
  }
  assertPluginRuntimeEnabled({
    pluginId: basePluginMeta.id,
    pluginName: basePluginMeta.name,
    action: '读取或更新行',
  });
  context?.signal.throwIfAborted();
  const db = workspaceDatabase(manager);
  const projectId = requireBaseProject(db, msg.request.containerId);
  if (msg.op === 'editView')
    return editLayout(
      db,
      projectId,
      msg.request.containerId,
      msg.request.expectedLayoutRevision,
      msg.request.change,
      context?.recordDocumentChange
    ).revision;
  if (msg.op === 'imageChoices') {
    const page = listProjectImages(projectId, {
      search: msg.request.query,
      afterAssetId: msg.request.afterAssetId,
    });
    return {
      items: page.items.map(({ assetId, originalName }) => ({ assetId, originalName })),
      nextAfterAssetId: page.nextAfterAssetId,
    };
  }
  if (msg.op === 'imageThumbnail')
    return readProjectImageThumbnail({ projectId, assetId: msg.request.assetId });
  if (msg.op === 'adoptImage')
    return adoptTableImage(db, msg.request.containerId, msg.request.bytes, msg.request.fileName);
  if (msg.op === 'layout') {
    const layout = readLayoutWithSources(db, msg.request.containerId);
    const task = taskBindings(layout);
    return {
      ...layout,
      ...(task
        ? { taskTable: true, taskTarget: { projectId, statusId: task.status.columnId } }
        : {}),
    };
  }
  if (msg.op === 'assigneeAgents')
    return listProjectAgents(projectId)
      .filter(agent => agent.assignable)
      .map(({ id, displayName }) => ({ id, displayName }));
  if (msg.op === 'relationTables')
    return relationTables(
      db,
      projectId,
      msg.request.columnId
        ? { containerId: msg.request.containerId, columnId: msg.request.columnId }
        : undefined
    );
  if (msg.op === 'saveViewColumns' || msg.op === 'saveViewSettings')
    return saveGridView(db, projectId, msg.request, context?.recordDocumentChange);
  if (
    msg.op === 'columnCreateMany' ||
    msg.op === 'columnTags' ||
    msg.op === 'columnPreview' ||
    msg.op === 'columnChange'
  )
    return isColumnFieldWork(msg)
      ? runRendererFieldWork(db, event, msg)
      : executeColumnMessage(db, projectId, msg, context?.recordDocumentChange);
  const runtime = rowsFor(db, projectId, true, event);
  const { source } = runtime;
  switch (msg.op) {
    case 'watch':
      subscriptions.watch(runtime, msg.request.containerId, msg.request.subscriptionId, context);
      return null;
    case 'relationCandidates':
      return relationCandidates(db, projectId, runtime.access.records, msg.request);
    case 'backlinks':
      return source.readBacklinks(msg.request.containerId, msg.request.rowId);
    case 'history':
      return source.readHistory(msg.request.containerId, msg.request.rowId);
    case 'createLinkedRow':
      return createLinkedRow(runtime, msg.request);
    case 'duplicateRow':
      return duplicateRow(runtime, msg.request);
    case 'moveBoardCard':
      return moveBoardCard(
        db,
        runtime,
        msg.request,
        msg.claimEnd ? { event, claimEnd: msg.claimEnd } : undefined
      );
    case 'moveRows':
    case 'deleteRows':
    case 'restoreRows':
    case 'appendRow':
    case 'addRow':
    case 'moveRow':
    case 'restoreRow':
    case 'deleteRow':
      return editGridRows(db, runtime, msg);
    case 'writeCellChunks':
      return pasteCellChunks(runtime, msg.request.containerId, msg.request.cells, context?.signal);
    case 'setColumnValues':
      return setColumnValues(runtime, msg.request, { kind: 'renderer', event, claimEnds: msg.claimEnds }, context?.signal);
    case 'writeCells':
      return pasteCells(db, runtime, msg.request.containerId, msg.request.cells, { event, claimEnds: msg.claimEnds });
    case 'delta':
      return source.delta(msg.request, msg.known);
    case 'window':
      return source.readWindow(msg.request);
    case 'statistics':
      return source.statistics(msg.request, msg.columnIds);
    case 'groups':
      return source.groups(msg.request, msg.columnId);
    case 'find':
      return source.find(msg.request, msg.search);
    case 'count':
      return source.count(msg.request);
    case 'orderRows':
      return source.orderRows(msg.request, msg.rowIds, msg.groups);
    case 'locate':
      return source.locate(msg.request, msg.rowId);
    case 'write':
      return source.writeCell(msg.request, msg.claimEnd);
  }
}
export function rowIpc(
  rowsFor: BaseRowsFor,
  subscriptions: ReturnType<typeof createRowSubscriptions>,
  batches: ReturnType<typeof generationBatches>,
  csv: ReturnType<typeof csvIpc>
): BackendPluginIpcContribution {
  return {
    channels: [
      rowInvoke,
      taskInvoke,
      generationChannel,
      managementChannel,
      csvChannel,
      agentReviewChannel,
      ingestChannel,
    ],
    register(manager, register) {
      register(basePluginMeta.id, ingestChannel, (event, payload) => ({
        success: true,
        data: handleIngestRequest(workspaceDatabase(manager), event, payload),
      }));
      register(basePluginMeta.id, agentReviewChannel, (event, payload) => ({
        success: true,
        data: handleAgentReview(manager, event, payload, rowsFor),
      }));
      register(basePluginMeta.id, csvChannel, async (event, payload) => ({
        success: true,
        data: await csv.handle(workspaceDatabase(manager), event, payload),
      }));
      register(basePluginMeta.id, managementChannel, (event, payload) => {
        assertPluginRuntimeEnabled({
          pluginId: basePluginMeta.id,
          pluginName: basePluginMeta.name,
          action: '查看项目管理',
        });
        const msg = managementRequest.parse(payload),
          context = readBackendPluginRendererContext(event);
        context?.signal.throwIfAborted();
        const db = workspaceDatabase(manager),
          { records } = rowsFor(db, msg.projectId).access;
        if (msg.op === 'read')
          return { success: true, data: projectManagement(db, msg.projectId, records) };
        if (msg.op === 'window')
          return {
            success: true,
            data: readManagementWindow(
              db,
              msg.projectId,
              records,
              msg.filter,
              msg.start,
              msg.limit
            ),
          };
        if (msg.op === 'tables')
          return { success: true, data: readManagementTables(db, msg.projectId, records) };
        if (msg.op === 'count')
          return {
            success: true,
            data: readManagementWindow(db, msg.projectId, records, 'waiting', 0, 0).total,
          };
        if ('subscriptionId' in msg) {
          if (msg.op === 'watch')
            subscriptions.register(msg.subscriptionId, context, () =>
              records.subscribe(null, () =>
                broadcastRendererPluginMessage(basePluginMeta.id, managementChanged, {
                  subscriptionId: msg.subscriptionId,
                })
              )
            );
          else subscriptions.release(msg.subscriptionId, context);
        }
        return { success: true, data: null };
      });
      register(basePluginMeta.id, generationChannel, async (event, payload) => ({
        success: true,
        data: await handleGeneration(workspaceDatabase(manager), rowsFor, batches, event, payload),
      }));
      register(basePluginMeta.id, taskInvoke, (event, payload) => ({
        success: true,
        data: handleTaskRequest(workspaceDatabase(manager), rowsFor, event, payload),
      }));
      register(basePluginMeta.id, rowInvoke, async (event, payload) => ({
        success: true,
        data: await handleRowRequest(manager, rowsFor, subscriptions, event, payload),
      }));
    },
  };
}

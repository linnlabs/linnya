import { taskColumnsMigration } from './features/baseDocument/taskColumnsMigration';
import { ingestMigration } from './features/ingest';
import { upsertMigration } from './features/recordWrites/upsert';
import { creatorMigration } from './features/projectManagement/creator';
import { csvIpc } from './adapters/csvIpc';
import { csvProgress } from '../shared/features/csv/messages';
import { csvMigration } from './features/csv/importView';
import { managementChanged } from '../shared/features/projectManagement/messages';
import { broadcastRendererPluginMessage } from '@plugin/backend/pluginRendererPush';
import { Logger } from '@plugin/backend/workspaceRuntime';
import { generationChanged } from '../shared/features/generation/messages';
import { submitPluginGeneration } from '@plugin/backend/pluginGeneration';
import { generationBatches } from './features/generation/batches';
import { taskNoteTimeMigration } from './features/tasks/noteHistory';
import { handoffMigration } from './features/tasks/handoffs';
import path from 'node:path';
import { reviewMigration, reviewAuthorMigration } from './features/tasks/reviews';
import { rowChanged } from '../shared/features/rowWindow/messages';
import { createRowSubscriptions } from './adapters/rowSubscriptions';
import { projectWorkItems } from './features/projectManagement/workItems';
import { projectTemplates } from './features/projectTemplates/initialize';
import { rowIpc } from './adapters/rowIpc';
import { agentReviewMigration, agentReviewRecordsMigration } from './features/agentReview';
import { agentReviewChanged } from '../shared/features/agentReview/messages';
import { createBaseRows } from './features/rowWindow/runtime';
import { openBaseRecords, workspaceDatabase, type OpenBaseRecords } from './adapters/baseHost';
import type { PluginBackendContribution } from '@plugin/backend/pluginContribution';
import { createBaseCli } from '../cli';
import { baseManifest, basePluginMeta } from '../shared/manifest/basePlugin';
import { createBaseDocumentHook } from './features/baseDocument/documentHook';
import {
  baseDocumentMigration,
  columnDuplicationMigration,
  columnGenerationUndoMigration,
  columnFormatUndoMigration,
  baseColumnChangeMigration,
} from './features/baseDocument/migration';

// 通用贡献只要求文档钩子摘要。校验合同的同时保留工厂实际返回的读写能力，供集成调用方检查。
export function createBaseBackendPlugin(
  open: OpenBaseRecords = openBaseRecords,
  submit: typeof submitPluginGeneration = submitPluginGeneration
): PluginBackendContribution<ReturnType<typeof createBaseDocumentHook>> {
  const rowsFor = createBaseRows(open);
  const logger = new Logger('BaseGeneration');
  const batches = generationBatches(submit, containerId => {
    try {
      broadcastRendererPluginMessage(basePluginMeta.id, generationChanged, { containerId });
    } catch (error) {
      // 已确认的批次独立于窗口运行；通知失败不能把已启动的请求报告成未提交。
      logger.error('生成批次窗口通知投递失败', { containerId, error: String(error) });
    }
  });
  const subscriptions = createRowSubscriptions();
  const csv = csvIpc(rowsFor);
  const ipc = rowIpc(rowsFor, subscriptions, batches, csv);
  let serviceManager: unknown;
  return {
    projectTemplates: projectTemplates(() => workspaceDatabase(serviceManager)),
    projectWorkItems: projectWorkItems(() => workspaceDatabase(serviceManager), open),
    ipc: {
      ...ipc,
      register(manager, registrar) {
        serviceManager = manager;
        ipc.register(manager, registrar);
      },
    },
    runtimeEffects: [
      { id: 'base-csv-imports', activate() {}, deactivate: csv.close },
      { id: 'base-generation-batches', activate() {}, deactivate: batches.close },
      { id: 'base-row-subscriptions', activate() {}, deactivate: subscriptions.close },
    ],
    rendererPush: { channels: [rowChanged, managementChanged, csvProgress, generationChanged, agentReviewChanged] },
    // 磁盘安装的技能由宿主从制品目录发现，源码内联时须交付同一个资源根。
    skillResourceRoots: ['disk', 'disk-only'].includes(
      process.env.LINNYA_PLUGIN_BACKEND_LOADING ?? ''
    )
      ? []
      : [path.resolve(process.cwd(), 'packages/plugins/base/resources/skills')],
    meta: basePluginMeta,
    ownedTables: baseManifest.ownedTables,
    pluginMigrations: [
      baseDocumentMigration,
      baseColumnChangeMigration,
      reviewMigration,
      handoffMigration,
      csvMigration,
      creatorMigration,
      taskNoteTimeMigration,
      columnDuplicationMigration,
      agentReviewMigration,
      agentReviewRecordsMigration,
      columnGenerationUndoMigration,
      upsertMigration,
      taskColumnsMigration,
      reviewAuthorMigration,
      columnFormatUndoMigration,
      ingestMigration,
    ],
    documentTypeHooks: [createBaseDocumentHook(open)],
    pluginCli: createBaseCli(rowsFor),
  };
}
export const backendPlugin = createBaseBackendPlugin();

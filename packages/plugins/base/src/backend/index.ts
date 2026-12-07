import { creatorMigration } from './features/projectManagement/creator';
import { csvIpc } from './adapters/csvIpc';
import { csvProgress } from '../shared/features/csv/messages';
import { csvMigration } from './features/csv/importView';
import { managementChanged } from '../shared/features/projectManagement/messages';
import { submitPluginGeneration } from '@plugin/backend/pluginGeneration';
import { generationBatches } from './features/generation/batches';
import { taskNoteTimeMigration } from './features/tasks/noteHistory';
import { handoffMigration } from './features/tasks/handoffs';
import path from 'node:path';
import { reviewMigration } from './features/tasks/reviews';
import { rowChanged } from '../shared/features/rowWindow/messages';
import { createRowSubscriptions } from './adapters/rowSubscriptions';
import { projectTemplates } from './features/projectTemplates/initialize';
import { rowIpc, workspaceDatabase } from './adapters/rowIpc';
import { createBaseRows } from './features/rowWindow/runtime';
import { openBaseRecords, type OpenBaseRecords } from './adapters/baseHost';
import type { PluginBackendContribution } from '@plugin/backend/pluginContribution';
import { createBaseCli } from '../cli';
import { baseManifest, basePluginMeta } from '../shared/manifest/basePlugin';
import { createBaseDocumentHook } from './features/baseDocument/documentHook';
import {
  baseDocumentMigration,
  baseColumnChangeMigration,
} from './features/baseDocument/migration';

export function createBaseBackendPlugin(
  open: OpenBaseRecords = openBaseRecords,
  submit: typeof submitPluginGeneration = submitPluginGeneration
): PluginBackendContribution {
  const rowsFor = createBaseRows(open);
  const batches = generationBatches(submit);
  const subscriptions = createRowSubscriptions();
  const csv = csvIpc(rowsFor);
  const ipc = rowIpc(rowsFor, subscriptions, batches, csv);
  let serviceManager: unknown;
  return {
    projectTemplates: projectTemplates(() => workspaceDatabase(serviceManager)),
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
    rendererPush: { channels: [rowChanged, managementChanged, csvProgress] },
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
    ],
    documentTypeHooks: [createBaseDocumentHook(open)],
    pluginCli: createBaseCli(rowsFor),
  };
}
export const backendPlugin = createBaseBackendPlugin();

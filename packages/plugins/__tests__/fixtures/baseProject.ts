import {
  registerDocumentTypeBackendHook,
  unregisterDocumentTypeBackendHook,
} from '@plugin/backend/documentTypeBackendHook';
import { createSemanticRecordTestRuntime } from '@linnya/plugin-host-contract/backend/semanticRecordTestRuntime';
import { DatabaseService } from 'src/electron-main/services/database';
import { WorkspaceService } from 'src/electron-main/services/workspace/workspace';
import { createProjectLifecycle } from 'src/domains/projects';
import { createBaseBackendPlugin } from '../../base/src/backend';
import { editLayout } from '../../base/src/backend/features/baseDocument/editLayout';
import {
  installPluginHostTestRuntime,
  resetPluginHostTestRuntime,
} from 'src/plugin-sdk/backend/testRuntime';
import type { OpenBaseRecords } from '../../base/src/backend/adapters/baseHost';

export async function baseWorkspace(path = ':memory:', schemaVersion?: number) {
  const databaseService = new DatabaseService(path);
  installPluginHostTestRuntime({
    installedPluginIds: ['platform', 'base'],
    enabledPluginIds: ['platform', 'base'],
  });
  const plugin = createBaseBackendPlugin();
  databaseService.initialize({
    lifecycleBootstrap(db) {
      for (const migration of plugin.pluginMigrations ?? []) {
        if (schemaVersion === undefined || migration.version <= schemaVersion) migration.up(db);
      }
    },
  });
  const db = databaseService.getDb();
  const workspaceService = new WorkspaceService(db);
  const context = { databaseService, workspaceService };
  const projectId = createProjectLifecycle(db).create({ name: '供应商' });
  const hook = plugin.documentTypeHooks?.[0];
  if (!hook?.createDocument) throw new Error('文档入口缺失');
  registerDocumentTypeBackendHook(hook);
  const create = (name: string) =>
    hook.createDocument?.({ context, projectId, name, parentId: null });
  const table = await create('报价.base'),
    other = await create('备选.base');
  if (!table || !other) throw new Error('未能创建表');
  const tableId = table.documentId,
    otherId = other.documentId;
  return {
    db,
    context,
    projectId,
    tableId,
    otherId,
    plugin,
    close() {
      unregisterDocumentTypeBackendHook(hook.docType, hook);
      databaseService.close();
      resetPluginHostTestRuntime();
    },
  };
}
export async function baseProject() {
  const workspace = await baseWorkspace();
  const { db, projectId, tableId, otherId } = workspace;
  const records = createSemanticRecordTestRuntime({
    projectId,
    documents: [tableId, otherId].map(id => ({ id, revision: 1, inTrash: false, container: true })),
  });
  const open: OpenBaseRecords = scope => {
    if (scope.projectId !== projectId || scope.db !== db) throw new Error('项目未绑定');
    return { records, optionsFor: () => [{ id: 'open', label: '待核实' }] };
  };
  editLayout(db, projectId, tableId, 0, {
    kind: 'bind',
    columns: [
      { columnId: 'vendor', type: 'text', label: '供应商', settings: { multiline: true } },
      { columnId: 'price', type: 'number', label: '报价', settings: { decimalPlaces: 2 } },
      { columnId: 'stage', type: 'status' },
      { columnId: 'link', type: 'relation' },
    ],
  });
  return { ...workspace, records, open, plugin: createBaseBackendPlugin(open) };
}

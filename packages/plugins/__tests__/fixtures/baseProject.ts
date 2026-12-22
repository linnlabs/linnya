import { adaptPluginMigrationDatabase } from 'src/features/plugins/infrastructure/sqlite/plugin-migration.runner';
import { adaptDocumentTypeBackendDatabase, documentHookConnection } from 'src/app-hosts/linnya/plugin-registry/documentTypeBackendDatabaseAdapter';
import { ensureBuiltinBackendPluginsRegistered } from 'src/app-hosts/linnya/plugin-registry/builtin';
import {
  registerDocumentTypeBackendHook,
  unregisterDocumentTypeBackendHook,
} from '@plugin/backend/documentTypeBackendHook';
import { createSemanticRecordPort } from '@plugin/backend/semanticRecords';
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

export function legacyBaseWorkspace(path = ':memory:', schemaVersion?: number) {
  return baseWorkspace(path, schemaVersion, true);
}
export async function baseWorkspace(path = ':memory:', schemaVersion?: number, historical = false) {
  const databaseService = new DatabaseService(path);
  installPluginHostTestRuntime({
    installedPluginIds: ['platform', 'base'],
    enabledPluginIds: ['platform', 'base'],
  });
  ensureBuiltinBackendPluginsRegistered({ requireComplete: true });
  const plugin = createBaseBackendPlugin();
  databaseService.initialize({
    lifecycleBootstrap(db) {
      const migrationDb = adaptPluginMigrationDatabase(db);
      for (const migration of plugin.pluginMigrations ?? []) {
        if (schemaVersion === undefined || migration.version <= schemaVersion) migration.up(migrationDb);
      }
    },
  });
  const db = databaseService.getDb();
  // 让投影和语义记录按文档钩子的窄合同读取，原连接仅供宿主和测试数据准备使用。
  const hookDb = adaptDocumentTypeBackendDatabase(db);
  const workspaceService = new WorkspaceService(db);
  const context = { databaseService, workspaceService };
  const projectId = createProjectLifecycle(db).create({ name: '供应商' });
  const hook = plugin.documentTypeHooks?.[0];
  if (!hook?.createDocument) throw new Error('文档入口缺失');
  if (!historical) registerDocumentTypeBackendHook(hook);
  const create = (name: string) => {
    // 现有业务场景从旧版空表开始，覆盖有专属标签和更早无标签的正文。
    const node = workspaceService.createNode({ type: 'base', projectId, name, parentId: null });
    db.prepare('INSERT INTO base_documents (node_id,content_json) VALUES (?, ?)').run(
      node.id,
      JSON.stringify({
        formatVersion: 1,
        views: [],
        ...(!historical && {
          tableTagId: createSemanticRecordPort(hookDb, projectId).readOwnedTagId(node.id),
        }),
      })
    );
    return { documentId: node.id };
  };
  const table = await create('报价.base'),
    other = await create('备选.base');
  if (historical) registerDocumentTypeBackendHook(hook);
  if (!table || !other) throw new Error('未能创建表');
  const tableId = table.documentId,
    otherId = other.documentId;
  return {
    db,
    hookDb,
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
    // 预览和文档钩子分别传入原连接和 Host 适配器，校验它们是否指向同一项目连接。
    const connection = documentHookConnection(scope.db) ?? scope.db;
    if (scope.projectId !== projectId || connection !== db) throw new Error('项目未绑定');
    return {
      records,
      optionsFor: () => [{ id: 'open', label: '待核实' }],
      agentName: () => null,
    };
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

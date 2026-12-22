// @vitest-environment jsdom
import { adaptPluginMigrationDatabase } from 'src/features/plugins/infrastructure/sqlite/plugin-migration.runner';
import { adaptDocumentTypeBackendDatabase } from 'src/app-hosts/linnya/plugin-registry/documentTypeBackendDatabaseAdapter';
import { createProjectTable } from '../base/src/renderer/features/baseDocument/createProjectTable';
import * as rowTransport from '../base/src/renderer/features/rowWindowTransport';
import { readLayout, readStoredContent } from '../base/src/backend/features/baseDocument/content';
import { expect, it, vi } from 'vitest';
import * as workspaceRuntime from '@plugin/renderer/workspaceRuntime';
import { backendPlugin } from '@plugin/base/backend';
import { rendererPlugin } from '@plugin/base/renderer';
import {
  registerDocumentType,
  getRegisteredDocumentTypeByCreateRequestType,
  clearRegisteredDocumentTypesForTest,
} from '@/app/plugins/documentTypeRegistry';
import { createPinia } from 'pinia';
import { createSSRApp } from 'vue';
import { renderToString } from 'vue/server-renderer';
import { getDocumentTypeBackendHook } from '@plugin/backend/documentTypeBackendHook';
import { createWorkspaceDocumentEditorProviderResolver } from 'src/app-hosts/linnya/adapters/document-editor/createWorkspaceDocumentEditorProviderResolver';
import { createWorkspaceDocumentLifecycleProviderResolver } from 'src/app-hosts/linnya/adapters/document-lifecycle/createWorkspaceDocumentLifecycleProviderResolver';
import { backendPluginRegistry } from 'src/app-hosts/linnya/plugin-registry/registry';
import { createProjectLifecycle } from 'src/domains/projects';
import { DatabaseService } from 'src/electron-main/services/database';
import { WorkspaceService } from 'src/electron-main/services/workspace/workspace';
import { readWorkspaceEditorDocument } from 'src/features/workspace/document-editor/orchestration/readWorkspaceEditorDocument';
import { createWorkspaceDocument } from 'src/features/workspace/document-lifecycle/orchestration/createWorkspaceDocument';
import { readWorkspaceVfsNode } from 'src/features/workspace/vfs';
import { duplicateWorkspaceDocument } from 'src/features/workspace/document-lifecycle/orchestration/duplicateWorkspaceDocument';
import { readWorkspaceNodeTextSnapshot } from 'src/features/workspace/infrastructure/sqlite/node-text-snapshot/nodeTextSnapshot.service';
import {
  installPluginHostTestRuntime,
  resetPluginHostTestRuntime,
} from 'src/plugin-sdk/backend/testRuntime';

it('creates, opens, duplicates and trashes an empty base through Workspace', async () => {
  const databaseService = new DatabaseService(':memory:');
  const installedPluginIds = ['platform', backendPlugin.meta.id];
  installPluginHostTestRuntime({ installedPluginIds, enabledPluginIds: installedPluginIds });
  try {
    backendPluginRegistry.register(backendPlugin, { allowPluginCli: true });
    databaseService.initialize({
      lifecycleBootstrap(db) {
        const migrationDb = adaptPluginMigrationDatabase(db);
        for (const migration of backendPlugin.pluginMigrations ?? []) migration.up(migrationDb);
      },
    });
    const db = databaseService.getDb();
    const workspace = new WorkspaceService(db);
    const projectId = createProjectLifecycle(db).create({ name: '资料' });
    const resolveProvider = createWorkspaceDocumentLifecycleProviderResolver({
      db,
      databaseService,
      workspaceService: workspace,
    });
    const editor = createWorkspaceDocumentEditorProviderResolver({
      db,
      mutationPublisher: { publish() {} },
    });
    for (const contribution of rendererPlugin.documentTypes ?? [])
      registerDocumentType(contribution);
    const table = getRegisteredDocumentTypeByCreateRequestType('base');
    if (!table?.fileHandler) throw new Error('缺少多维表格的文件会话');
    const create = () =>
      createWorkspaceDocument({
        workspace,
        resolveProvider,
        rawType: table.createRequestType,
        projectId,
        parentId: null,
        name: table.defaultName,
      });
    const copy = (nodeId: string) =>
      duplicateWorkspaceDocument({ workspace, resolveProvider, nodeId });
    const open = (documentId: string) =>
      readWorkspaceEditorDocument({
        documentId,
        workspaceService: workspace,
        resolveProvider: editor,
      });
    vi.spyOn(workspaceRuntime, 'createWorkspaceDocument').mockImplementation(async args => ({
      success: true,
      data: await createWorkspaceDocument({
        workspace,
        resolveProvider,
        rawType: args.type,
        projectId: args.projectId,
        parentId: null,
        name: args.name,
        nameConflict: args.nameConflict,
      }),
    }));
    const created = await createProjectTable(projectId, '未命名多维表格');
    if (!created.success || !created.data) throw new Error('未能从项目概览创建表');
    const { documentId } = created.data;
    const { nodeId } = await copy(documentId);
    // 表名里的“/”不能留在文件名里，否则这张表按路径会被当成两级目录、再也读不到。
    const slashed = await createProjectTable(projectId, ' A/B 对比/');
    if (!slashed.success || !slashed.data) throw new Error('未能创建带分隔符的表');
    expect(
      await readWorkspaceVfsNode({
        db, projectId, path: '/A-B 对比.base', conversationId: null, instanceId: 'default',
      })
    ).toMatchObject({ ok: true, node: { inode: `workspace:${slashed.data.documentId}` } });
    expect(() => createProjectTable(projectId, ' / ')).toThrow('请输入表名。');
    workspace.deleteNode(slashed.data.documentId);
    // 只替换 IPC 传输，两端仍运行真实文件会话和 Workspace 的打开流程。
    vi.spyOn(workspaceRuntime, 'readWorkspaceDocument').mockImplementation(async target => ({
      success: true,
      data: await open(target.documentId),
    }));
    vi.spyOn(workspaceRuntime, 'notifyWorkspaceDocumentOpened').mockImplementation(async target => {
      workspace.notifyDocumentOpened(target.documentId);
      return { success: true };
    });
    vi.spyOn(rowTransport, 'readCurrentLayout').mockImplementation(async id => readLayout(db, id));
    const session = { type: table.fileHandler.type, documentId };
    await table.fileHandler.open(session);
    expect(workspace.getNode(documentId)?.access_count).toBe(1);
    const page = createSSRApp(table.surfaceComponent);
    page.use(createPinia());
    expect(await renderToString(page)).toContain('标题');
    const content = {
      formatVersion: 2,
      revision: 0,
      columns: [{ type: 'text', label: '标题' }],
      views: [{ id: 'grid', name: '表格' }],
      tableTagId: expect.any(String),
    };
    const hookDb = adaptDocumentTypeBackendDatabase(db);
    const storedBeforeTrash = readStoredContent(hookDb, documentId);
    const original = (await open(documentId)).content;
    expect(nodeId).not.toBe(documentId);
    expect(workspace.getNode(documentId)?.name).toBe('未命名多维表格.base');
    expect((await open(documentId)).content).toMatchObject(content);
    expect((await open(nodeId)).content).toMatchObject(content);
    expect(readWorkspaceNodeTextSnapshot(db, nodeId)?.text).toContain('标题');
    const hook = getDocumentTypeBackendHook('base');
    if (!hook?.writeDocument || !hook.createDocument) throw new Error('缺少已启用的文档入口');
    const context = { databaseService, workspaceService: workspace };
    const text = JSON.stringify(original);
    expect(() =>
      hook.createDocument?.({
        context,
        projectId,
        parentId: null,
        name: '导入.base',
        content: text,
      })
    ).toThrow('空表');
    expect(() =>
      hook.writeDocument?.({ context, projectId, documentId, documentName: '表', content: text })
    ).toThrow('只读');
    expect(editor('base')?.write).toBeUndefined();

    workspace.deleteNode(documentId);
    await expect(open(documentId)).rejects.toThrow();
    await expect(copy(documentId)).rejects.toThrow();
    expect((await open(nodeId)).content).toMatchObject(content);
    expect(readStoredContent(hookDb, documentId)).toEqual(storedBeforeTrash);

    db.prepare('UPDATE base_documents SET content_json = ? WHERE node_id = ?').run(
      '{"formatVersion":2,"views":[]}',
      nodeId
    );
    await expect(table.fileHandler.open({ ...session, documentId: nodeId })).rejects.toThrow(
      '格式'
    );
    expect(workspace.getNode(nodeId)?.access_count).toBe(0);
    await expect(copy(nodeId)).rejects.toThrow('格式');
    expect(workspace.getChildNodes(null, projectId)).toHaveLength(1);
    installPluginHostTestRuntime({ installedPluginIds, enabledPluginIds: ['platform'] });
    await expect(create()).rejects.toThrow();
    await expect(copy(nodeId)).rejects.toThrow();
  } finally {
    clearRegisteredDocumentTypesForTest();
    vi.restoreAllMocks();
    backendPluginRegistry.clear();
    resetPluginHostTestRuntime();
    databaseService.close();
  }
});

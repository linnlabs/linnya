import { defineProjectTemplateContract } from '@linnya/plugin-host-contract/backend/__tests__/projectTemplateContract';
import { backendPluginRegistry } from 'src/app-hosts/linnya/plugin-registry/registry';
import { getEnabledProjectTemplates } from 'src/app-hosts/linnya/plugin-registry/registeredContributions';
import { clearPluginRuntimeStateForTests, setPluginRuntimeStateForTests } from 'src/app-hosts/linnya/plugin-registry/pluginRuntimeState';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createProjectLifecycle, PROJECT_SCHEMAS } from 'src/domains/projects';
import { createBackendRendererRequestRegistry } from 'src/app-hosts/linnya/adapters/backend-renderer-requests/orchestration/createBackendRendererRequestRegistry';
import { createBackendRendererIpcStyleRegistrar } from 'src/app-hosts/linnya/adapters/backend-renderer-requests/orchestration/createBackendRendererIpcStyleRegistrar';
import { projectGateway } from '@/shared/ipc/projectGateway';
import { registerProjectHandlers } from './project-ipc';
import { createProjectDeletionUseCase } from 'src/app-hosts/linnya/application/project-deletion';
import { createSqliteProjectDeletionCatalog, PROJECT_DELETION_SCHEMA } from 'src/app-hosts/linnya/adapters/persistence/project-deletion';
import { CONVERSATION_SCHEMAS } from 'src/app-hosts/linnya/adapters/persistence/event-store/conversation.schema';

describe('Project Renderer gateway → Backend IPC → SQLite', () => {
  let db: Database.Database;
  let registry: ReturnType<typeof createBackendRendererRequestRegistry>;

  beforeEach(() => {
    db = new Database(':memory:');
    PROJECT_SCHEMAS.forEach(sql => db.exec(sql));
    CONVERSATION_SCHEMAS.forEach(sql => db.exec(sql));
    PROJECT_DELETION_SCHEMA.forEach(sql => db.exec(sql));
    registry = createBackendRendererRequestRegistry();
    registerProjectHandlers(
      () => createProjectLifecycle(db),
      createBackendRendererIpcStyleRegistrar(registry),
      createProjectDeletionUseCase({
        catalog: createSqliteProjectDeletionCatalog(db, createProjectLifecycle(db)),
        conversations: { requestDeletion: vi.fn(async () => true) },
      }),
      getEnabledProjectTemplates,
    );
    vi.stubGlobal('window', {
      electronAPI: {
        invoke: (channel: string, ...args: unknown[]) => registry.invoke(channel, args),
      },
    });
  });

  afterEach(() => {
    clearPluginRuntimeStateForTests();
    vi.unstubAllGlobals();
    db.close();
  });

  defineProjectTemplateContract('项目 IPC 与 SQLite', (pluginId, templates) => {
    backendPluginRegistry.register({ meta: { id: pluginId, name: 'Archive', description: '', version: '1', developer: 'Fixture', builtin: false }, projectTemplates: templates });
    function setEnabled(id: string, enabled: boolean) {
      setPluginRuntimeStateForTests({ installedPluginIds: [id], enabledPluginIds: enabled ? [id] : [] });
    }
    setEnabled(pluginId, true);
    return { setEnabled, readName: id => createProjectLifecycle(db).get(id).name,
      async list() {
        const result = await projectGateway.listTemplates();
        if (!result.success) throw Error(result.error);
        return result.data;
      },
      async create(input) {
        const result = await projectGateway.create(input);
        if (!result.success) throw Error(result.error);
        return result.data;
      },
    };
  });

  it('creates, lists, renames and deletes ordinary projects through the existing Desktop channels', async () => {
    const created = await projectGateway.create({ name: ' Research ', description: 'Notes' });
    if (!created.success) throw new Error(created.error);
    const projectId = created.data.projectId;
    const listed = await projectGateway.list();
    if (!listed.success) throw new Error(listed.error);
    expect(listed.data.projects).toHaveLength(1);
    expect(listed.data.projects[0]).toMatchObject({
      id: projectId,
      name: 'Research',
      can_delete: true,
    });
    expect(await projectGateway.update({ projectId, name: 'Renamed' })).toEqual({ success: true });
    expect(createProjectLifecycle(db).get(projectId)).toMatchObject({
      name: 'Renamed',
      description: 'Notes',
    });
    expect(await projectGateway.delete(projectId)).toEqual({ success: true });
    expect(await projectGateway.list()).toEqual({ success: true, data: { projects: [] } });
  });

  it('returns domain failures and rejects invalid input before changing project data', async () => {
    const created = await projectGateway.ensureDefault();
    if (!created.success) throw new Error(created.error);
    const projectId = created.data.projectId;
    expect(await projectGateway.delete(projectId)).toMatchObject({
      success: false,
      userMessage: { key: 'workspace.project.operation.defaultProjectDeleteBlocked' },
    });
    expect(await projectGateway.update({ projectId: 'missing', name: 'New' })).toMatchObject({
      success: false,
      userMessage: { key: 'workspace.project.operation.projectNotFound' },
    });
    expect(
      await registry.invoke('workspace:create-project', [
        { name: 'Ordinary', system_role: 'default' },
      ])
    ).toMatchObject({ success: false });
    expect(await projectGateway.create({ name: ' ' })).toMatchObject({ success: false });
    expect(await projectGateway.update({ projectId })).toMatchObject({ success: false });
    expect(createProjectLifecycle(db).list()).toHaveLength(1);
  });
});

import { defineProjectTemplateContract } from '@linnya/plugin-host-contract/backend/__tests__/projectTemplateContract';
import { backendPluginRegistry } from 'src/app-hosts/linnya/plugin-registry/registry';
import { getEnabledProjectTemplates } from 'src/app-hosts/linnya/plugin-registry/registeredContributions';
import { clearPluginRuntimeStateForTests, setPluginRuntimeStateForTests } from 'src/app-hosts/linnya/plugin-registry/pluginRuntimeState';
import Database from 'better-sqlite3';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createProjectLifecycle, createProjectLocalFolders, PROJECT_SCHEMAS, type ProjectLocalFolders } from 'src/domains/projects';
import { createNodeShellWorkingDirectoryFileSystemPort } from 'src/infra/adapters/command-runtime/working-directory';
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
  /** 每个用例独立的个人目录；里面的“数据”是 Linnya 自己的数据目录。 */
  let home: string;
  let localFolders: ProjectLocalFolders;

  beforeEach(() => {
    home = realpathSync(mkdtempSync(join(tmpdir(), 'linnya-local-folder-')));
    mkdirSync(join(home, '数据'));
    db = new Database(':memory:');
    PROJECT_SCHEMAS.forEach(sql => db.exec(sql));
    CONVERSATION_SCHEMAS.forEach(sql => db.exec(sql));
    PROJECT_DELETION_SCHEMA.forEach(sql => db.exec(sql));
    registry = createBackendRendererRequestRegistry();
    localFolders = createProjectLocalFolders(db, {
      fileSystem: createNodeShellWorkingDirectoryFileSystemPort(),
      boundary: {
        platform: process.platform === 'win32' ? 'windows' : 'macos',
        homeDirectory: home,
        dataDirectories: [join(home, '数据')],
      },
    });
    registerProjectHandlers(
      () => createProjectLifecycle(db),
      () => localFolders,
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
    rmSync(home, { recursive: true, force: true });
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

  describe('本地文件夹', () => {
    function folder(...names: string[]): string {
      const target = join(home, ...names);
      mkdirSync(target, { recursive: true });
      return target;
    }
    async function create(name: string, localFolder?: string): Promise<string> {
      const created = await projectGateway.create({ name, localFolder });
      if (!created.success) throw new Error(created.error);
      return created.data.projectId;
    }
    async function read(projectId: string) {
      const result = await projectGateway.readLocalFolder(projectId);
      if (!result.success) throw new Error(result.error);
      return result.data;
    }

    it('随项目登记真实位置，改名称不影响它；清空或删除项目都不动文件夹里的文件', async () => {
      const contracts = folder('文档', '合同 [2026]');
      writeFileSync(join(contracts, '租约.txt'), '原文');
      symlinkSync(join(home, '文档'), join(home, '入口'), 'junction');
      const checked = await projectGateway.checkLocalFolder(join(home, '入口', '合同 [2026]'));
      expect(checked).toMatchObject({ success: true, data: { path: contracts, available: true } });

      const projectId = await create('合同', join(home, '入口', '合同 [2026]'));
      expect(await read(projectId)).toMatchObject({ path: contracts, available: true });
      expect(await projectGateway.update({ projectId, name: '合同归档', description: '' })).toEqual({ success: true });
      expect(await read(projectId)).toMatchObject({ path: contracts, available: true });

      expect(await projectGateway.update({ projectId, name: '合同归档', localFolder: null })).toEqual({ success: true });
      expect(await read(projectId)).toBeNull();
      expect(await projectGateway.update({ projectId, name: '合同归档', localFolder: contracts })).toEqual({ success: true });
      // 登记了文件夹的空项目仍按空项目删除，不会被当成有内容。
      createProjectLifecycle(db).deleteEmpty(projectId);
      expect(readdirSync(contracts)).toEqual(['租约.txt']);
    });

    it('没有登记过就读不到；多个项目可以用同一个文件夹，互不影响', async () => {
      const shared = folder('共用');
      const plain = await create('不用文件夹');
      const [a, b] = [await create('甲', shared), await create('乙', shared)];
      expect(await read(plain)).toBeNull();
      await projectGateway.update({ projectId: a, name: '甲', localFolder: null });
      expect(await read(a)).toBeNull();
      expect(await read(b)).toMatchObject({ path: shared, available: true });
    });

    it('移走后显示找不到，仍能改项目名称；放回原处自动恢复', async () => {
      const original = folder('外接盘资料');
      const projectId = await create('资料', original);
      renameSync(original, join(home, '改名了'));
      expect(await read(projectId)).toMatchObject({ path: original, available: false });
      expect(await projectGateway.update({ projectId, name: '资料整理' })).toEqual({ success: true });
      expect(existsSync(original)).toBe(false);
      renameSync(join(home, '改名了'), original);
      expect(await read(projectId)).toMatchObject({ path: original, available: true });
    });

    it('原位置换成指向别处的链接时按找不到处理，不会跟到新位置', async () => {
      const inner = folder('外层', '内层');
      const projectId = await create('内层', inner);
      renameSync(inner, join(home, '外层', '旧内层'));
      symlinkSync(folder('没有同意过的位置'), inner, 'junction');
      expect(await read(projectId)).toMatchObject({ path: inner, available: false });
    });

    it('不能用的位置说明原因，并且不留下半个项目、不改原来的登记', async () => {
      const contracts = folder('合同');
      writeFileSync(join(home, '文件.txt'), '不是文件夹');
      const projectId = await create('合同', contracts);
      for (const [target, reason] of [
        [home, 'localFolderNotAllowed'],
        [join(home, '数据'), 'localFolderNotAllowed'],
        [folder('数据', '资料'), 'localFolderNotAllowed'],
        [join(home, '不存在'), 'localFolderNotFound'],
        [join(home, '文件.txt'), 'localFolderNotFound'],
      ]) {
        const failure = { success: false, userMessage: { key: `workspace.project.operation.${reason}` } };
        expect(await projectGateway.checkLocalFolder(target)).toMatchObject(failure);
        expect(await projectGateway.create({ name: '新项目', localFolder: target })).toMatchObject(failure);
        expect(await projectGateway.update({ projectId, name: '改名', localFolder: target })).toMatchObject(failure);
      }
      expect(createProjectLifecycle(db).list().map(project => project.name)).toEqual(['合同']);
      expect(await read(projectId)).toMatchObject({ path: contracts, available: true });
    });

    it('只改自己的登记，保留项目行里的其他内部数据', async () => {
      const projectId = await create('合同');
      db.prepare('UPDATE projects SET metadata_json = ? WHERE id = ?').run('{"other":1}', projectId);
      const metadata = () => db.prepare('SELECT metadata_json FROM projects WHERE id = ?').pluck().get(projectId);
      await projectGateway.update({ projectId, name: '合同', localFolder: folder('合同') });
      expect(await read(projectId)).toMatchObject({ available: true });
      await projectGateway.update({ projectId, name: '合同', localFolder: null });
      expect(metadata()).toBe('{"other":1}');
    });
  });
});

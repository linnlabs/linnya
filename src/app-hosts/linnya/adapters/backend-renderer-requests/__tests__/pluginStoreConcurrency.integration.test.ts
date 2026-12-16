import { hash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import JSZip from 'jszip';
import { afterEach, expect, it, onTestFinished, vi } from 'vitest';
import { PLUGIN_RENDERER_STYLESHEET_MANIFEST_PATH, type PluginStateView } from '@app/schemas';
import { RENDERER_UI_VERSION } from '@linnya/renderer-ui/version';
import { DatabaseService } from 'src/electron-main/services/database';
import { registerPluginsHandlers } from 'src/electron-main/ipc/handlers/plugins/plugins-ipc';
import * as catalog from 'src/electron-main/ipc/handlers/plugins/orchestration/pluginRemoteCatalog';
import { PluginStateService } from 'src/features/plugins/infrastructure/sqlite/plugin-state.service';
import { clearPluginSkillSourceRootsForTests } from 'src/features/skills/pluginSkillSources';
import { BackendRuntimeOwner } from '../../../backend-runtime/orchestration/backendRuntimeOwner';
import { ensureBuiltinBackendPluginsRegistered, resetBackendPluginRegistrationForRuntimeChange } from '../../../plugin-registry/builtin';
import { PLATFORM_PLUGIN_META } from '../../../plugin-registry/builtin/platform-meta';
import { clearPluginRuntimeDatabaseForTests, setPluginRuntimeDatabase } from '../../../plugin-registry/pluginRuntimeState';
import { createBackendRendererIpcStyleRegistrar, createBackendRendererRequestRegistry } from '..';

// 商店请求走真实的 SQLite、下载解包、迁移、磁盘装配和变更通知。无需启动桌面窗口、模型或工作进程。
vi.mock('src/electron-main/services/apiServer', () => ({ ApiServer: class { setupMiddleware() {} } }));
vi.mock('src/electron-main/services/serviceInitializer', () => ({ ServiceInitializer: class {} }));
vi.mock('src/electron-main/services/agentRuntimeSingletons', () => ({
  getRunSupervisor: () => ({ list: async () => ({ runs: [] }) }),
}));
vi.mock('../../../plugin-registry/builtin/platform.backend', async () => ({
  platformBackendPlugin: { meta: (await import('../../../plugin-registry/builtin/platform-meta')).PLATFORM_PLUGIN_META },
}));
vi.mock('../../../plugin-registry/hiddenWorkerPluginRuntime', () => ({ syncBackendPluginHiddenWorkers: vi.fn() }));

const remoteId = 'remote-fixture';
const bundledId = 'bundled-fixture';
const initialVersion = '1.0.0';
const ids = [remoteId, bundledId];

function artifactFiles(id: string, release: string) {
  const meta = { id, version: release, name: id, description: id, developer: 'Linnya' };
  const files = {
    'plugin.json': JSON.stringify({
      ...meta, details: [id], compat: { rendererUi: RENDERER_UI_VERSION },
      entry: { backend: './backend.cjs', renderer: './renderer.js' },
    }),
    'backend.cjs': `exports.backendPlugin = { meta: ${JSON.stringify({ ...meta, builtin: false })} };`,
    'renderer.js': 'export const rendererPlugin = {};',
    [PLUGIN_RENDERER_STYLESHEET_MANIFEST_PATH]: JSON.stringify({ schemaVersion: 1, stylesheets: [] }),
  };
  const sums = Object.entries(files).map(([file, text]) => `${hash('sha512', text)}  ${file}\n`).join('');
  return { ...files, SHA512SUMS: sums };
}

function preparePluginSources(root: string) {
  const bundledRoot = path.join(root, 'bundled');
  const declarations = path.join(root, 'declarations');
  vi.stubEnv('LINNYA_PLUGIN_ROOT', path.join(root, 'installed'));
  vi.stubEnv('LINNYA_RESOLVED_BUNDLED_PLUGIN_ROOT', bundledRoot);
  vi.stubEnv('LINNYA_RESOLVED_PLUGIN_DECLARATION_ROOT', declarations);
  vi.stubEnv('LINNYA_PLUGIN_DIRECT_DIRS', '');
  vi.stubEnv('LINNYA_PLUGIN_BACKEND_DIRECT_DIRS', '');
  vi.stubEnv('LINNYA_PLUGIN_RENDERER_BUNDLE', 'disk');
  for (const [file, text] of Object.entries(artifactFiles(bundledId, initialVersion))) {
    const target = path.join(bundledRoot, bundledId, file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, text);
  }
  fs.mkdirSync(path.join(declarations, remoteId), { recursive: true });
  fs.writeFileSync(path.join(declarations, remoteId, 'plugin.json'), artifactFiles(remoteId, initialVersion)['plugin.json']);

  const downloads = new Map<string, ArrayBuffer>();
  let release = initialVersion;
  vi.spyOn(catalog, 'createCatalogReleaseSource').mockImplementation(id => ({
    async resolve() {
      const zip = new JSZip();
      for (const [file, text] of Object.entries(artifactFiles(id, release))) zip.file(file, text);
      const bytes = await zip.generateAsync({ type: 'arraybuffer' });
      const url = `https://fixture.invalid/${id}/${release}.zip`;
      downloads.set(url, bytes);
      return { url, version: release, rendererUi: RENDERER_UI_VERSION, sha512: hash('sha512', new Uint8Array(bytes)) };
    },
  }));
  const duringDownload = vi.fn<() => Promise<unknown>>();
  vi.spyOn(globalThis, 'fetch').mockImplementation(async input => {
    await duringDownload();
    const url = input instanceof Request ? input.url : String(input);
    return new Response(downloads.get(url));
  });
  return {
    setRelease(next: string) { release = next; },
    duringDownload(operation: () => Promise<unknown>) { duringDownload.mockImplementationOnce(operation); },
  };
}

async function createStore() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'plugin-store-'));
  const databaseService = new DatabaseService(':memory:');
  onTestFinished(() => {
    resetBackendPluginRegistrationForRuntimeChange();
    clearPluginRuntimeDatabaseForTests();
    clearPluginSkillSourceRootsForTests();
    databaseService.close();
    fs.rmSync(root, { force: true, recursive: true });
  });
  const sources = preparePluginSources(root);
  databaseService.initialize();
  setPluginRuntimeDatabase(databaseService.getDb());
  new PluginStateService(databaseService.getDb()).ensureBuiltinInstalled([PLATFORM_PLUGIN_META]);
  resetBackendPluginRegistrationForRuntimeChange();
  const applicationVersion = '1.0.0';
  ensureBuiltinBackendPluginsRegistered({ applicationVersion });
  const runtimeOwner = new BackendRuntimeOwner(
    { binaryPath: '', platform: 'darwin', environment: {} },
    async () => { throw new Error('unexpected worker launch'); },
    { pluginBootstrapScriptPath: '', semanticSchemaScriptPath: '', audioProcessingScriptPath: '' },
    { developmentRoot: root, appDataRoot: root, workspaceRoot: root, workspaceRootIsCustom: false },
    applicationVersion,
  );
  vi.spyOn(runtimeOwner, 'getServices').mockReturnValue({
    databaseService,
    get transcriptionService(): never { throw new Error('unused'); },
    get documentOcr(): never { throw new Error('unused'); },
  });
  const registry = createBackendRendererRequestRegistry();
  let lastList: Promise<unknown> | undefined;
  await registerPluginsHandlers({
    runtimeOwner, ipc: createBackendRendererIpcStyleRegistrar(registry), applicationVersion, packaged: true,
    distributionIdentity: { kind: 'official', packaged: true, releaseChannel: 'stable', releaseKeyId: 'fixture' },
    fileReveal: { revealInFileManager: vi.fn() },
    rendererIntegration: {
      // 按变更通知的时点读取商店，事后再读会漏掉过早通知或缺少末次通知的问题。
      publishPluginsChanged() { lastList = registry.invoke('plugins:store-list', []); },
      publishPluginDataChanged: vi.fn(),
      publishPluginInstallProgress: vi.fn(),
    },
  });
  async function change(
    ...args: ['installBundled' | 'installFromRemote' | 'uninstall', string] | ['set-enabled', string, boolean]
  ) {
    const [action, ...payload] = args;
    const result = await registry.invoke(`plugins:${action}`, payload);
    expect(result).toMatchObject({ success: true });
    return result;
  }
  await change('installBundled', bundledId);
  await change('installFromRemote', remoteId);
  return {
    ...sources,
    change,
    async expectPublished(expected: Record<string, PluginStateView['state']>) {
      const list = await lastList;
      const items = Object.entries(expected).map(([id, state]) =>
        expect.objectContaining({ meta: expect.objectContaining({ id }), state }));
      expect(list).toMatchObject({ success: true, data: { items: expect.arrayContaining(items) } });
      const unavailable = expect.objectContaining({ runtimeUnavailable: true });
      expect(list).not.toMatchObject({ data: { items: expect.arrayContaining([unavailable]) } });
      const entries = await registry.invoke('plugins:renderer-entries', []);
      const enabled = Object.keys(expected).filter(id => expected[id] === 'enabled');
      expect(entries).toMatchObject({ success: true, data: { length: enabled.length } });
      for (const pluginId of enabled) {
        expect(entries).toMatchObject({ data: expect.arrayContaining([expect.objectContaining({ pluginId })]) });
      }
      return list;
    },
  };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

it('同版重装下载期间另一插件重建注册表，两个插件都能在商店启停并提供渲染入口', async () => {
  const store = await createStore();
  await Promise.all(ids.map(id => store.change('uninstall', id)));
  await store.expectPublished({ [remoteId]: 'missing', [bundledId]: 'missing' });

  // 明确让随包安装在远程下载中间完成，不依赖机器速度或网络时延。
  store.duringDownload(() => store.change('installBundled', bundledId));
  const result = await store.change('installFromRemote', remoteId);
  await store.expectPublished({ [remoteId]: 'enabled', [bundledId]: 'enabled' });
  expect(result).toMatchObject({ data: { restartRequired: false } });
  for (const enabled of [false, true]) {
    await Promise.all(ids.map(id => store.change('set-enabled', id, enabled)));
    const state = enabled ? 'enabled' : 'disabled';
    await store.expectPublished({ [remoteId]: state, [bundledId]: state });
  }
});

it('换版重装与另一插件卸载交错，只有重装的插件提供入口', async () => {
  const store = await createStore();
  await store.change('uninstall', remoteId);
  store.setRelease('1.1.0');
  store.duringDownload(() => store.change('uninstall', bundledId));
  const result = await store.change('installFromRemote', remoteId);
  expect(result).toMatchObject({ data: { version: '1.1.0', restartRequired: false } });
  await store.expectPublished({ [remoteId]: 'enabled', [bundledId]: 'missing' });
});

it('并发在线更新保留各自的启停状态和正在服务的后端版本', async () => {
  const store = await createStore();
  await store.change('set-enabled', remoteId, false);
  store.setRelease('1.1.0');
  await Promise.all(ids.map(id => store.change('installFromRemote', id)));
  const list = await store.expectPublished({ [remoteId]: 'disabled', [bundledId]: 'enabled' });
  for (const id of ids) {
    const updated = expect.objectContaining({
      meta: expect.objectContaining({ id, version: initialVersion }), pendingRestartVersion: '1.1.0',
    });
    expect(list).toMatchObject({ data: { items: expect.arrayContaining([updated]) } });
  }
});

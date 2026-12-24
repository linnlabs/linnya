import { hash } from 'node:crypto';
import fs from 'node:fs';
import Module from 'node:module';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createToolContextFixture } from '@linnlabs/linnkit/testkit';
import { ToolRegistry } from 'src/app-hosts/linnya/adapters/tools/toolRegistry';
import { currentActionActor, withActionActor } from 'src/domains/action-ledger';
import { backendPluginRegistry } from 'src/app-hosts/linnya/plugin-registry/registry';
import { pluginDiagnostics } from 'src/app-hosts/linnya/plugin-registry/diagnostics';
import {
  bootstrapBuiltinPluginLifecycle,
  resetBackendPluginRegistrationForRuntimeChange,
} from 'src/app-hosts/linnya/plugin-registry/builtin';
import {
  assertBackendPluginCanDeactivate,
  beginBackendPluginRuntimeShutdown,
  hasActiveBackendPluginWork,
  stopBackendPluginRuntimeEffects,
  syncBackendPluginRuntimeEffects,
} from 'src/app-hosts/linnya/plugin-registry/runtimeEffectRuntime';
import {
  clearPluginRuntimeStateForTests,
  setPluginRuntimeStateForTests,
} from 'src/app-hosts/linnya/plugin-registry/pluginRuntimeState';
import { derivePluginAwareToolContext } from 'src/app-hosts/linnya/plugin-registry/toolContextDerivation';
import { PLUGIN_PLATFORM_STATE_SCHEMAS } from 'src/features/plugins/infrastructure/sqlite/plugin-state.schema';
import { PluginStateService } from 'src/features/plugins/infrastructure/sqlite/plugin-state.service';
import { installPluginFromBundledAndActivate } from 'src/features/plugins/install/orchestration/installPluginFromBundledAndActivate';
import {
  clearBackendPluginIpcHandlersForTest,
  invokeBackendPluginIpcHandler,
  registerBackendPluginIpcHandler,
} from '@plugin/backend/pluginIpcRuntime';
import { resolveDiskPluginUpgradePlan } from '../../install/diskPluginUpgradePlan';
import { loadBackendPluginsFromDisk } from '../diskPluginLoader';
import {
  seedBundledPlugins,
  stageBundledPluginForExplicitInstall,
} from '../pluginRuntimeBootstrap';

const meta = {
  id: 'demo',
  version: '2.0.0',
  name: 'Demo',
  description: 'Demo plugin',
  developer: 'Linnya',
  builtin: false,
};
const appVersion = '1.0.0';
const toolMetadata = `
  const { BaseTool } = require('@plugin/backend/toolRuntime');
  class DemoMetadata extends BaseTool {
    name = 'demo_tool';
    get description() { return 'Demo tool'; }
    parameters = { type: 'object', properties: { text: { type: 'string', description: 'Text' } }, required: ['text'] };
  }
`;
const declaration = `
  const { onFirstUse } = require('@plugin/backend/pluginContribution');
  ${toolMetadata}
  module.exports.backendPlugin = {
    meta: require('./plugin.json'),
    toolClasses: [class extends DemoMetadata {
      validateArguments = onFirstUse;
      getExecutionSummary = onFirstUse;
      run = onFirstUse;
      streaming = { emitPlaceholder: true, describe: onFirstUse };
    }],
    documentTypeHooks: [{
      docType: 'demo', displayName: 'Demo', isEnabled: () => true, readVfsContent: onFirstUse,
    }],
    ipc: { channels: ['read', 'write'], register: onFirstUse },
    runtimeEffects: ['first', 'second'].map(id => ({
      id, activate: onFirstUse, deactivate: onFirstUse, beginDeactivation: onFirstUse,
      hasActiveWork: onFirstUse, getDeactivationBlocker: onFirstUse,
    })),
    toolContextBindingMigrators: [{ migrate: onFirstUse }],
    pluginMigrations: [{ version: 1, description: 'demo', up(db) { db.exec('CREATE TABLE demo(id TEXT)'); } }],
  };
`;
const backend = `
  const { sliceTextByUnitsZhEn } = require('@plugin/backend/textUnitRuntime');
  ${toolMetadata}
  const record = step => require('node:fs').appendFileSync(__dirname + '/steps', step + '\\n');
  record('load');
  let services;
  module.exports.backendPlugin = {
    meta: require('./plugin.json'),
    toolClasses: [class extends DemoMetadata {
      #calls = 0;
      constructor() { super(); record('tool'); }
      validateArguments(args) {
        return args.text ? { success: true } : { success: false, error: 'empty text' };
      }
      getExecutionSummary(text) { return text + ':' + this.#calls; }
      streaming = (tool => ({
        emitPlaceholder: true,
        describe() { return [this.emitPlaceholder, tool.getExecutionSummary('stream')]; },
      }))(this);
      run(args, context) {
        if (args.error) throw args.error;
        this.#calls++;
        if (args.reply) return args.reply(args, context);
        return Promise.resolve(this.getExecutionSummary(args.text));
      }
    }],
    documentTypeHooks: [{
      docType: 'demo', displayName: 'Demo', isEnabled: () => true,
      readVfsContent({ nodeName }) {
        record('read');
        return { contentType: 'text/plain', text: this.displayName + sliceTextByUnitsZhEn(nodeName, 1) };
      },
    }],
    ipc: {
      channels: ['read', 'write'],
      register(manager, register) {
        services = manager;
        record('register:' + manager.actor()?.kind);
        register('demo', 'read', (event, payload) => ({ manager, event, payload, actor: manager.actor() }));
        register('demo', 'write', async () => manager);
      },
    },
    runtimeEffects: ['first', 'second'].map(id => ({
      id,
      activate() { record(id); services?.activated(services.actor()); },
      deactivate(reason) { record('stop:' + reason); },
      beginDeactivation() { record('begin'); },
      hasActiveWork() { return true; },
      getDeactivationBlocker() { return 'active-tool'; },
    })),
    toolContextBindingMigrators: [{ migrate() { record('migrate'); } }],
  };
`;

let root: string;
let pluginDir: string;
function writePlugin(dir: string, source: string, version = meta.version, deferred = true) {
  const entry = {
    backend: 'index.cjs',
    ...(deferred ? { backendDeclaration: 'declaration.cjs' } : {}),
  };
  const files = {
    'plugin.json': JSON.stringify({ ...meta, version, details: ['demo'], entry }),
    'index.cjs': source,
    ...(deferred ? { 'declaration.cjs': declaration } : {}),
  };
  fs.mkdirSync(dir, { recursive: true });
  const checksums = Object.entries(files).map(([name, content]) => {
    fs.writeFileSync(path.join(dir, name), content);
    return hash('sha512', content) + '  ' + name;
  });
  fs.writeFileSync(path.join(dir, 'SHA512SUMS'), checksums.join('\n'));
}
function load() {
  const [plugin] = loadBackendPluginsFromDisk({ directPluginDirs: [pluginDir], appVersion });
  return plugin.contribution;
}
function steps() {
  const file = path.join(pluginDir, 'steps');
  return fs.existsSync(file) ? fs.readFileSync(file, 'utf8').trim().split('\n') : [];
}
const read = {
  db: {
    prepare() {
      throw new Error('此投影不读取数据库');
    },
  },
  nodeId: 'doc',
  nodeName: '示例',
  nodePath: 'doc.demo',
};

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'linnya-deferred-plugin-'));
  pluginDir = path.join(root, 'bundled/demo');
  pluginDiagnostics.clear();
});
afterEach(async () => {
  await stopBackendPluginRuntimeEffects();
  clearBackendPluginIpcHandlersForTest();
  resetBackendPluginRegistrationForRuntimeChange();
  clearPluginRuntimeStateForTests();
  vi.unstubAllEnvs();
  fs.rmSync(root, { recursive: true, force: true });
});

describe('磁盘插件按首次业务调用加载', () => {
  it('工具登记只读目录，参数校验、执行与嵌套策略共享真实实例，重新启用后实例独立', async () => {
    writePlugin(pluginDir, backend);
    backendPluginRegistry.register(load());
    setPluginRuntimeStateForTests({ enabledPluginIds: ['demo'] });
    const registry = new ToolRegistry({ strictInitialization: true });
    expect(registry.getToolInfo('demo_tool')).toMatchObject({
      description: 'Demo tool',
      requiredParams: ['text'],
    });
    const definition = registry.getToolDefinition('demo_tool');
    expect(definition?.streaming?.emitPlaceholder).toBe(true);
    expect(steps()).toEqual([]);
    expect(registry.validateToolCall('demo_tool', { text: '' })).toEqual({
      success: false,
      error: 'empty text',
    });
    const context = createToolContextFixture();
    await expect(
      registry.executeTool('demo_tool', { text: 'first' }, context)
    ).resolves.toMatchObject({
      success: true,
      result: 'first:1',
    });
    const policy = definition?.streaming;
    if (!policy || !('describe' in policy) || typeof policy.describe !== 'function') {
      throw new Error('缺少嵌套策略方法');
    }
    expect(policy.describe()).toEqual([true, 'stream:1']);
    expect(steps()).toEqual(['load', 'tool']);

    registry.withdrawPluginTools('demo');
    setPluginRuntimeStateForTests({ installedPluginIds: ['demo'], enabledPluginIds: [] });
    registry.reinitialize();
    expect(registry.getTool('demo_tool')).toBeUndefined();
    setPluginRuntimeStateForTests({ enabledPluginIds: ['demo'] });
    registry.reinitialize();
    registry.restorePluginTools('demo');
    await expect(
      registry.executeTool('demo_tool', { text: 'again' }, context)
    ).resolves.toMatchObject({
      success: true,
      result: 'again:1',
    });
    expect(steps()).toEqual(['load', 'tool', 'tool']);
  });

  it('直接执行原样传递参数、上下文、Promise 和同步异常', () => {
    writePlugin(pluginDir, backend);
    const Tool = load().toolClasses?.[0];
    if (!Tool) throw new Error('未登记工具');
    const tool = new Tool();
    const context = createToolContextFixture();
    const result = Promise.resolve('ok');
    const args = {
      reply: vi.fn<(input: unknown, context: unknown) => Promise<string>>(() => result),
    };
    expect(steps()).toEqual([]);
    expect(tool.run(args, context)).toBe(result);
    expect(args.reply.mock.calls[0]?.[0]).toBe(args);
    expect(args.reply.mock.calls[0]?.[1]).toBe(context);
    const error = new Error('业务失败');
    expect.assertions(6);
    try {
      tool.run({ error }, context);
    } catch (caught) {
      expect(caught).toBe(error);
    }
    expect(steps()).toEqual(['load', 'tool']);
  });

  it('轻量查询不加载，文档同步读取在真实对象上执行并保留参数和 SDK 作用域，旧入口仍直接执行', () => {
    writePlugin(pluginDir, backend);
    const original: unknown = Reflect.get(Module, '_load');
    const hook = load().documentTypeHooks?.[0];
    expect(hook?.isEnabled?.()).toBe(true);
    expect(steps()).toEqual([]);
    expect(Reflect.get(Module, '_load')).toBe(original);
    expect(hook?.readVfsContent?.(read)).toEqual({ contentType: 'text/plain', text: 'Demo示' });
    expect(Reflect.get(Module, '_load')).toBe(original);
    expect(steps()).toEqual(['load', 'read']);

    pluginDir = path.join(root, 'legacy');
    writePlugin(pluginDir, backend, '1.0.0', false);
    load();
    expect(steps()).toEqual(['load']);
  });

  it('IPC 首次调用以插件身份用原服务注册、按宿主顺序启用，业务仍记在用户头上，重建登记表不打断运行', async () => {
    writePlugin(pluginDir, backend);
    const contribution = load();
    backendPluginRegistry.register(contribution);
    // 启用时宿主可能立刻回调插件刚登记的能力，不能因此再加载一遍。
    const activated = vi.fn(() => contribution.documentTypeHooks?.[0].readVfsContent?.(read));
    const manager = { actor: currentActionActor, activated };
    const [ipc] = backendPluginRegistry.getIpcRegistrations(null);
    ipc.register(manager, registerBackendPluginIpcHandler);
    const effects = backendPluginRegistry.getRuntimeEffectRegistrations(null).reverse();
    await syncBackendPluginRuntimeEffects(effects);
    expect(steps()).toEqual([]);
    const event = {};
    const result = await withActionActor({ kind: 'user' }, () =>
      invokeBackendPluginIpcHandler('demo', 'read', event, 'payload')
    );
    expect(result).toEqual({ manager, event, payload: 'payload', actor: { kind: 'user' } });
    expect(activated.mock.calls).toEqual([
      [{ kind: 'plugin', pluginId: 'demo' }],
      [{ kind: 'plugin', pluginId: 'demo' }],
    ]);
    await expect(invokeBackendPluginIpcHandler('demo', 'write', event, null)).resolves.toBe(
      manager
    );
    const running = ['load', 'register:plugin', 'second', 'read', 'first', 'read'];
    expect(steps()).toEqual(running);

    // 开关别的插件会重建登记表。同一份清单若得到新的转发对象，正在运行的效果会被当成旧版本停掉。
    resetBackendPluginRegistrationForRuntimeChange();
    clearBackendPluginIpcHandlersForTest();
    backendPluginRegistry.register(load());
    await syncBackendPluginRuntimeEffects(
      backendPluginRegistry.getRuntimeEffectRegistrations(null)
    );
    expect(steps()).toEqual(running);
    backendPluginRegistry
      .getIpcRegistrations(null)[0]
      .register(manager, registerBackendPluginIpcHandler);
    await expect(invokeBackendPluginIpcHandler('demo', 'write', event, null)).resolves.toBe(
      manager
    );
    expect(hasActiveBackendPluginWork()).toBe(true);
    expect(() => assertBackendPluginCanDeactivate('demo')).toThrow();
    await stopBackendPluginRuntimeEffects();
    expect(steps().slice(-4)).toEqual([
      'begin',
      'begin',
      'stop:host-shutdown',
      'stop:host-shutdown',
    ]);
  });

  it('派生工具上下文、停用和退出不唤醒后端，撤销的启用不补做', async () => {
    writePlugin(pluginDir, backend);
    const contribution = load();
    backendPluginRegistry.register(contribution);
    setPluginRuntimeStateForTests({ installedPluginIds: ['demo'], enabledPluginIds: ['demo'] });
    const effects = backendPluginRegistry.getRuntimeEffectRegistrations(null);
    await syncBackendPluginRuntimeEffects(effects);
    const context = createToolContextFixture();
    derivePluginAwareToolContext(context, {});
    expect(hasActiveBackendPluginWork()).toBe(false);
    assertBackendPluginCanDeactivate('demo');
    await syncBackendPluginRuntimeEffects([]);
    await syncBackendPluginRuntimeEffects(effects);
    beginBackendPluginRuntimeShutdown();
    await stopBackendPluginRuntimeEffects();
    expect(steps()).toEqual([]);
    contribution.documentTypeHooks?.[0].readVfsContent?.(read);
    derivePluginAwareToolContext(context, {});
    expect(steps()).toEqual(['load', 'read', 'migrate']);
  });

  it('加载出错原样返回并记一次诊断，修复磁盘文件后原钩子可重试', () => {
    writePlugin(
      pluginDir,
      "throw Object.assign(new Error('broken backend'), { code: 'demo_error' })"
    );
    const hook = load().documentTypeHooks?.[0];
    const original: unknown = Reflect.get(Module, '_load');
    expect(() => hook?.readVfsContent?.(read)).toThrow(
      expect.objectContaining({ code: 'demo_error' })
    );
    expect(Reflect.get(Module, '_load')).toBe(original);
    expect(pluginDiagnostics.list()).toMatchObject([
      { pluginId: 'demo', level: 'error', message: expect.stringContaining('broken backend') },
    ]);
    fs.writeFileSync(path.join(pluginDir, 'index.cjs'), backend);
    expect(hook?.readVfsContent?.(read)?.text).toBe('Demo示');
  });

  it.each([
    ['声明的频道没有登记', '', 'demo/write'],
    ['登记了没有声明的频道', "register('demo', 'extra', async () => manager);", 'demo/extra'],
  ])('%s时不执行业务，修好后仍能用原有的转发入口', async (_name, registration, channel) => {
    writePlugin(
      pluginDir,
      backend.replace("register('demo', 'write', async () => manager);", registration)
    );
    const contribution = load();
    const manager = { actor: currentActionActor };
    contribution.ipc?.register(manager, registerBackendPluginIpcHandler);
    const invoke = () => invokeBackendPluginIpcHandler('demo', 'read', null, null);
    await expect(invoke()).rejects.toThrow(channel);
    fs.writeFileSync(path.join(pluginDir, 'index.cjs'), backend);
    await expect(invoke()).resolves.toMatchObject({ manager });
    // 登记到一半的那份实例不能留用，修好后必须重新求值。
    expect(steps().filter(step => step === 'load')).toHaveLength(2);
  });

  it('同步调用不能等待补做的异步启用', () => {
    writePlugin(pluginDir, backend.replace('activate() {', 'async activate() {'));
    const contribution = load();
    contribution.runtimeEffects?.[0].activate();
    expect(() => contribution.documentTypeHooks?.[0].readVfsContent?.(read)).toThrow(
      '必须同步完成'
    );
    expect(steps()).toEqual(['load', 'first']);
  });
});

describe('坏的完整入口不能进入迁移', () => {
  it.each(['随包升级', '显式安装'])('%s 保持原有指针和数据库', mode => {
    const bundledPluginRoot = path.dirname(pluginDir);
    const userPluginRoot = path.join(root, 'installed');
    const active = path.join(userPluginRoot, 'demo/active.json');
    const db = new Database(':memory:');
    try {
      for (const ddl of PLUGIN_PLATFORM_STATE_SCHEMAS) db.exec(ddl);
      const state = new PluginStateService(db);
      writePlugin(pluginDir, "throw new Error('broken candidate')");
      if (mode === '随包升级') {
        const previous = { ...meta, version: '1.0.0', builtin: true };
        state.ensureBuiltinInstalled([previous]);
        writePlugin(path.join(userPluginRoot, 'demo/1.0.0'), backend, previous.version, false);
        fs.writeFileSync(active, JSON.stringify({ version: previous.version }));
        vi.stubEnv('LINNYA_PLUGIN_ROOT', userPluginRoot);
        vi.stubEnv('LINNYA_RESOLVED_BUNDLED_PLUGIN_ROOT', bundledPluginRoot);
        seedBundledPlugins({ bundledPluginRoot, userPluginRoot });
        bootstrapBuiltinPluginLifecycle(db, appVersion);
        expect(JSON.parse(fs.readFileSync(active, 'utf8'))).toEqual({ version: previous.version });
        expect(state.getInstalledRecord('demo')?.version).toBe(previous.version);
      } else {
        const result = installPluginFromBundledAndActivate({
          db,
          userPluginRoot,
          pluginId: 'demo',
          knownPlugins: [meta],
          appVersion,
          stageBundledPlugin: () =>
            stageBundledPluginForExplicitInstall({
              bundledPluginRoot,
              userPluginRoot,
              pluginId: 'demo',
            }),
          resolveUpgradePlan: resolveDiskPluginUpgradePlan,
        });
        expect(result.status).toBe('failed');
        expect(fs.existsSync(active)).toBe(false);
        expect(state.getInstalledRecord('demo')?.installed).toBe(false);
      }
      expect(pluginDiagnostics.list()).toContainEqual(
        expect.objectContaining({
          pluginId: 'demo',
          message: expect.stringContaining('broken candidate'),
        })
      );
      expect(
        db.prepare("SELECT version FROM plugin_migrations WHERE plugin_id = 'demo'").all()
      ).toEqual([]);
      expect(
        db.prepare("SELECT name FROM sqlite_master WHERE name = 'demo'").get()
      ).toBeUndefined();
    } finally {
      db.close();
    }
  });
});

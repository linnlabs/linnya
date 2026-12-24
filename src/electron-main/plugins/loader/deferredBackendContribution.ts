import { isPromise } from 'node:util/types';
import { errorToString, isRecord } from '@linnya/foundation';
import { withActionActor } from 'src/domains/action-ledger';
import { pluginDiagnostics } from '../../../app-hosts/linnya/plugin-registry/diagnostics';
import type {
  BackendPluginIpcContribution,
  BackendPluginIpcHandler,
  BackendPluginIpcHandlerRegistrar,
  PluginBackendContribution,
} from '../../../app-hosts/linnya/plugin-registry/types';
import { onFirstUse } from '../../../plugin-sdk/backend/pluginContribution';

type ContributionPath = readonly (string | number)[];
type PrepareBackend = (backend: PluginBackendContribution) => void;
type LoadBackend = (prepare: PrepareBackend) => PluginBackendContribution;

// registry 重建时，CLI 和运行效果都用引用识别同一个实例。与 Node 的清单模块同寿命，不能按插件 ID 跨版本复用。
const boundDeclarations = new WeakMap<PluginBackendContribution, PluginBackendContribution>();

function invokeAt(
  backend: PluginBackendContribution,
  path: ContributionPath,
  receiver: unknown,
  args: unknown[]
): unknown {
  let target: unknown = backend;
  for (const key of path) {
    target = typeof target === 'object' && target !== null ? Reflect.get(target, key) : undefined;
  }
  if (typeof target !== 'function' || target === onFirstUse) {
    throw new Error(`插件完整后端缺少函数: ${path.join('.')}`);
  }
  return Reflect.apply(target, receiver, args);
}

/** 只复制包含占位的分支，不能改写 require 缓存里的原清单，也不能展开 Set、类实例或真函数。 */
function bindDeclaration(
  declaration: PluginBackendContribution,
  forward: (path: ContributionPath) => unknown
): PluginBackendContribution {
  function visit(value: unknown, path: ContributionPath): unknown {
    if (value === onFirstUse) return forward(path);
    if (Array.isArray(value)) {
      const items = value.map((item: unknown, index) => visit(item, [...path, index]));
      return items.some((item, index) => !Object.is(item, value[index])) ? items : value;
    }
    if (!isRecord(value)) return value;
    const prototype: unknown = Object.getPrototypeOf(value);
    return prototype === Object.prototype || prototype === null ? bindObject(value, path) : value;
  }

  function bindObject<T extends object>(source: T, path: ContributionPath): T {
    let result = source;
    for (const key of Object.keys(source)) {
      const value: unknown = Reflect.get(source, key);
      const bound = visit(value, [...path, key]);
      if (Object.is(bound, value)) continue;
      if (result === source) result = { ...source };
      Reflect.set(result, key, bound);
    }
    return result;
  }

  return bindObject(declaration, []);
}

export function deferredBackendContribution(
  declaration: PluginBackendContribution,
  load: LoadBackend
): PluginBackendContribution {
  const existing = boundDeclarations.get(declaration);
  if (existing) return existing;

  const pluginId = declaration.meta.id;
  let loaded: PluginBackendContribution | undefined;
  let registerIpc: PrepareBackend | undefined;
  const activations = new Map<number, PrepareBackend>();

  function backendForUse(trigger: string): PluginBackendContribution {
    if (loaded) return loaded;
    const startedAt = performance.now();
    try {
      // 所有补登记都成功才发布实例。失败时仍保留宿主已给出的登记和启用意图。
      loaded = load(backend => {
        registerIpc?.(backend);
        for (const activate of activations.values()) activate(backend);
      });
      registerIpc = undefined;
      activations.clear();
      // 没用过这个插件却出现这一行，说明空闲时的调用碰到了占位，按触发位置查。
      const elapsedMs = Math.round(performance.now() - startedAt);
      console.log(
        `[plugin-loader] Loaded full backend ${pluginId}@${declaration.meta.version} on first use of ${trigger} (${elapsedMs} ms)`
      );
      return loaded;
    } catch (error) {
      pluginDiagnostics.record({
        level: 'error',
        pluginId,
        capability: null,
        message: `首次加载插件后端 ${declaration.meta.version} 失败: ${errorToString(error)}`,
      });
      throw error;
    }
  }

  function deferredRegister(
    ipc: BackendPluginIpcContribution
  ): BackendPluginIpcContribution['register'] {
    return function (this: unknown, manager, registrar) {
      if (loaded) {
        invokeAt(loaded, ['ipc', 'register'], this, [manager, registrar]);
        return;
      }
      // 宿主刷新分发表会先清除旧频道，只保留最近一次注册的服务入口与转发目标。
      const handlers = new Map<string, BackendPluginIpcHandler>();
      function handlerFor(channel: string): BackendPluginIpcHandler {
        const handler = handlers.get(channel);
        if (!handler) throw new Error(`插件 IPC 未登记: ${pluginId}/${channel}`);
        return handler;
      }
      for (const channel of ipc.channels) {
        registrar(pluginId, channel, function (this: unknown, event, payload) {
          backendForUse(`ipc ${channel}`);
          return handlerFor(channel).call(this, event, payload);
        });
      }
      registerIpc = backend => {
        handlers.clear();
        const collect: BackendPluginIpcHandlerRegistrar = (owner, channel, handler) => {
          if (owner !== pluginId || !ipc.channels.includes(channel)) {
            throw new Error(`插件 IPC 未声明: ${owner}/${channel}`);
          }
          handlers.set(channel, handler);
        };
        invokeAt(backend, ['ipc', 'register'], this, [manager, collect]);
        // 文档或 CLI 也能触发加载，不能等到缺失的频道被调用才暴露注册错误。
        for (const channel of ipc.channels) handlerFor(channel);
      };
    };
  }

  const contribution = bindDeclaration(declaration, path => {
    const [group, index, method] = path;
    if (group === 'ipc' && index === 'register' && declaration.ipc) {
      return deferredRegister(declaration.ipc);
    }
    return function (this: unknown, ...args: unknown[]) {
      if (!loaded) {
        if (group === 'toolContextBindingMigrators' && method === 'migrate') return;
        if (group === 'runtimeEffects' && typeof index === 'number') {
          switch (method) {
            case 'activate':
              activations.set(index, backend => {
                // 触发加载的是用户或 Agent，补做启用仍属于插件自己的账本作用域。
                const result = withActionActor({ kind: 'plugin', pluginId }, () =>
                  invokeAt(backend, path, this, args)
                );
                if (isPromise(result)) {
                  // 同步调用方会立刻收到合同错误，异步拒绝不能再次成为进程级未处理异常。
                  void result.catch(() => undefined);
                  throw new Error(`${pluginId} runtimeEffects[${index}].activate 必须同步完成`);
                }
              });
              return;
            case 'deactivate':
              activations.delete(index);
              return;
            case 'hasActiveWork':
              return false;
            case 'beginDeactivation':
            case 'getDeactivationBlocker':
              return;
          }
        }
      }
      return invokeAt(backendForUse(path.join('.')), path, this, args);
    };
  });
  boundDeclarations.set(declaration, contribution);
  return contribution;
}

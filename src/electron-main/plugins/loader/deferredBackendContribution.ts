import { isPromise } from 'node:util/types';
import { errorToString, isRecord } from '@linnya/foundation';
import { withActionActor } from 'src/domains/action-ledger';
import { pluginDiagnostics } from '../../../app-hosts/linnya/plugin-registry/diagnostics';
import type {
  BackendPluginIpcContribution,
  BackendPluginIpcHandler,
  BackendPluginIpcHandlerRegistrar,
  PluginBackendContribution,
  ToolClassCtor,
} from '../../../app-hosts/linnya/plugin-registry/types';
import { onFirstUse } from '../../../plugin-sdk/backend/pluginContribution';

type ContributionPath = readonly (string | number)[];
type PrepareBackend = (backend: PluginBackendContribution) => void;
type LoadBackend = (prepare: PrepareBackend) => PluginBackendContribution;

// registry 重建时，CLI 和运行效果都用引用识别同一个实例。与 Node 的清单模块同寿命，不能按插件 ID 跨版本复用。
const boundDeclarations = new WeakMap<PluginBackendContribution, PluginBackendContribution>();

/** 在真实对象上调用，this 与直接加载时相同。清单对象只有数据和占位，没有完整后端的私有状态。 */
function invokeAt(root: object, path: ContributionPath, args: unknown[]): unknown {
  let owner: unknown;
  let target: unknown = root;
  for (const key of path) {
    owner = target;
    target = typeof owner === 'object' && owner !== null ? Reflect.get(owner, key) : undefined;
  }
  if (typeof target !== 'function' || target === onFirstUse) {
    throw new Error(`插件完整后端缺少函数: ${path.join('.')}`);
  }
  return Reflect.apply(target, owner, args);
}

/** 只复制包含占位的分支，不能改写 require 缓存里的原清单，也不能展开 Set、类实例或真函数。 */
function bindPlaceholders<TSource extends object>(
  source: TSource,
  forward: (path: ContributionPath) => unknown,
  mode: 'copy' | 'instance' = 'copy'
): TSource {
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

  function bindObject<T extends object>(source: T, path: ContributionPath, inPlace = false): T {
    // 新工具只改自身含占位的字段。嵌套的策略可能被多个实例共用，仍然按分支复制。
    let result = source;
    const keys = inPlace ? Object.getOwnPropertyNames(source) : Object.keys(source);
    for (const key of keys) {
      const value: unknown = Reflect.get(source, key);
      const bound = visit(value, [...path, key]);
      if (Object.is(bound, value)) continue;
      if (!inPlace && result === source) result = { ...source };
      Reflect.set(result, key, bound);
    }
    return result;
  }

  return bindObject(source, [], mode === 'instance');
}

function deferredToolClass(
  Declaration: ToolClassCtor,
  index: number,
  backendForUse: (trigger: string) => PluginBackendContribution
): ToolClassCtor {
  type ToolInstance = InstanceType<ToolClassCtor>;
  return class DeferredTool extends Declaration {
    // ToolClassCtor 只暴露抽象基类的实例类型。这些成员由清单类提供，不能生成覆盖它们的字段。
    declare readonly name: ToolInstance['name'];
    declare readonly description: ToolInstance['description'];
    declare readonly parameters: ToolInstance['parameters'];
    declare readonly run: ToolInstance['run'];

    constructor() {
      super();
      // 工具表每次重建都会创建新实例。校验、执行、摘要和嵌套策略须共享这个实例自己的真实工具。
      let tool: ToolInstance | undefined;
      bindPlaceholders(
        this,
        path =>
          (...args: unknown[]) => {
            if (!tool) {
              const trigger = `toolClasses[${index}].${path.join('.')}`;
              const Tool = backendForUse(trigger).toolClasses?.[index];
              if (!Tool) throw new Error(`插件完整后端缺少工具: ${trigger}`);
              tool = new Tool();
            }
            return invokeAt(tool, path, args);
          },
        'instance'
      );
    }
  };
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
      // 求值、补登记和启用都是插件自己的动作，不能记到触发加载的用户或 Agent 头上。
      loaded = withActionActor({ kind: 'plugin', pluginId }, () =>
        load(backend => {
          // 启用时插件可能立刻用到自己刚登记的能力，先公布实例才不会再次加载。
          loaded = backend;
          registerIpc?.(backend);
          for (const activate of activations.values()) activate(backend);
        })
      );
      registerIpc = undefined;
      activations.clear();
      // 没用过这个插件却出现这一行，说明空闲时的调用碰到了占位，按触发位置查。
      const elapsedMs = Math.round(performance.now() - startedAt);
      console.log(
        `[plugin-loader] Loaded full backend ${pluginId}@${declaration.meta.version} on first use of ${trigger} (${elapsedMs} ms)`
      );
      return loaded;
    } catch (error) {
      // 收回只完成一半的实例。宿主已给出的登记和启用意图仍在，下次使用重新补做。
      loaded = undefined;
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
    return (manager, registrar) => {
      if (loaded) {
        invokeAt(loaded, ['ipc', 'register'], [manager, registrar]);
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
        registrar(pluginId, channel, (event, payload) => {
          backendForUse(`ipc ${channel}`);
          return handlerFor(channel)(event, payload);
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
        invokeAt(backend, ['ipc', 'register'], [manager, collect]);
        // 文档或 CLI 也能触发加载，不能等到缺失的频道被调用才暴露注册错误。
        for (const channel of ipc.channels) handlerFor(channel);
      };
    };
  }

  const bound = bindPlaceholders(declaration, path => {
    const [group, index, method] = path;
    if (group === 'ipc' && index === 'register' && declaration.ipc) {
      return deferredRegister(declaration.ipc);
    }
    return (...args: unknown[]) => {
      if (!loaded) {
        if (group === 'toolContextBindingMigrators' && method === 'migrate') return;
        if (group === 'runtimeEffects' && typeof index === 'number') {
          switch (method) {
            case 'activate':
              activations.set(index, backend => {
                const result = invokeAt(backend, path, args);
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
      return invokeAt(backendForUse(path.join('.')), path, args);
    };
  });
  const contribution = bound.toolClasses
    ? {
        ...bound,
        toolClasses: bound.toolClasses.map((Tool, i) => deferredToolClass(Tool, i, backendForUse)),
      }
    : bound;
  boundDeclarations.set(declaration, contribution);
  return contribution;
}

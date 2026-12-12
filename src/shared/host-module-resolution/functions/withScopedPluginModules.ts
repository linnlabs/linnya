import Module from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

type CommonJsLoad = (
  request: string,
  parent: NodeModule | null | undefined,
  isMain: boolean
) => unknown;

function isCommonJsLoad(value: unknown): value is CommonJsLoad {
  return typeof value === 'function';
}

function readRawCommonJsLoad(): CommonJsLoad {
  const load = Reflect.get(Module, '_load');
  if (!isCommonJsLoad(load)) {
    throw new Error('[plugin-loader] Node Module._load is not available.');
  }

  return load;
}

function callCommonJsLoad(
  load: CommonJsLoad,
  request: string,
  parent: NodeModule | null | undefined,
  isMain: boolean
): unknown {
  return Reflect.apply(load, Module, [request, parent, isMain]);
}

function normalizeExistingPath(filePath: string): string {
  try {
    return fs.realpathSync.native(filePath);
  } catch {
    return path.resolve(filePath);
  }
}

function isInsideDirectory(filePath: string, directoryPath: string): boolean {
  const relative = path.relative(directoryPath, filePath);
  return (
    relative === '' || (!!relative && !relative.startsWith('..') && !path.isAbsolute(relative))
  );
}

function isPluginOwnedParent(parent: NodeModule | null | undefined, pluginDir: string): boolean {
  if (!parent?.filename) {
    return false;
  }

  return isInsideDirectory(normalizeExistingPath(parent.filename), pluginDir);
}

export function withScopedPluginModules<T>(
  pluginDir: string,
  modules: ReadonlyMap<string, unknown>,
  loadContribution: () => T
): T {
  const normalizedPluginDir = normalizeExistingPath(pluginDir);
  const originalLoad = readRawCommonJsLoad();
  // Node CJS 没有针对 createRequire 的裸 specifier alias API；插件 artifact 又会保留
  // @plugin/backend/* external。这里必须短暂接管解析，但只允许插件目录内的父模块消费，
  // 并在本次 backend entry 加载结束后恢复，避免旧实现那种进程级常驻副作用。
  const scopedLoad: CommonJsLoad = (request, parent, isMain) => {
    if (isPluginOwnedParent(parent, normalizedPluginDir) && modules.has(request)) {
      return modules.get(request);
    }

    return callCommonJsLoad(originalLoad, request, parent, isMain);
  };

  Reflect.set(Module, '_load', scopedLoad);
  try {
    return loadContribution();
  } finally {
    Reflect.set(Module, '_load', originalLoad);
  }
}

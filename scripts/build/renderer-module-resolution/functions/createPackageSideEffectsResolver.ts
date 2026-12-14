import fs from 'node:fs';
import path from 'node:path';

import { createFilter, normalizePath } from 'vite';

type PackageSideEffectsMatcher = (id: string) => boolean;

interface PackageManifestSummary {
  readonly name: string | undefined;
  readonly sideEffects: boolean | readonly unknown[] | undefined;
}

/**
 * 为 Rollup `treeshake.moduleSideEffects` 提供与 Vite `package.json#sideEffects` 一致的回退判定。
 *
 * 为什么需要它：Vite 6 的 `vite:resolve` 只对裸包导入和相对导入读取 `package.json#sideEffects`，
 * 对 `resolve.alias` 改写后的绝对路径不附带 `moduleSideEffects`，Rollup 因而回退到默认 `true`。
 * 当同一个包内模块既被别名导入（如 `@app/schemas/commands`）又被包内相对路径导入（如 `./commands`）时，
 * 并发加载中谁先完成 `fetchModule` 就会锁定该模块整次构建的 `moduleSideEffects`，导致 chunk 导入顺序
 * 与产物哈希偶发漂移；匿名子目录清单（仅含 `{ "type": "module" }`）也会让相对导入丢失外层包声明。
 */
export function createPackageSideEffectsResolver(): (id: string, external: boolean) => boolean {
  const matcherByDirectory = new Map<string, PackageSideEffectsMatcher | null>();

  function cacheVisited(
    directories: readonly string[],
    matcher: PackageSideEffectsMatcher | null,
  ): void {
    for (const directory of directories) {
      matcherByDirectory.set(directory, matcher);
    }
  }

  function resolveMatcherForDirectory(startDirectory: string): PackageSideEffectsMatcher | null {
    const visitedDirectories: string[] = [];
    let currentDirectory = startDirectory;

    while (true) {
      if (matcherByDirectory.has(currentDirectory)) {
        const cached = matcherByDirectory.get(currentDirectory) ?? null;
        cacheVisited(visitedDirectories, cached);
        return cached;
      }

      visitedDirectories.push(currentDirectory);
      const manifest = readNearestManifest(currentDirectory);
      if (manifest) {
        if (manifest.sideEffects !== undefined) {
          const compiled = compileSideEffectsMatcher(manifest.sideEffects, currentDirectory);
          cacheVisited(visitedDirectories, compiled);
          return compiled;
        }
        // 带 name 的 package.json 是独立包边界：未声明 sideEffects 时维持 Rollup 默认 `true`，
        // 避免误继承外层仓或父包的 sideEffects；无 name 的子目录清单（如 `{ "type": "module" }`）
        // 只声明模块格式，需要继续向上读取所属包的 sideEffects。
        if (manifest.name) {
          cacheVisited(visitedDirectories, null);
          return null;
        }
      }

      const parentDirectory = path.dirname(currentDirectory);
      if (parentDirectory === currentDirectory) {
        cacheVisited(visitedDirectories, null);
        return null;
      }
      currentDirectory = parentDirectory;
    }
  }

  return (id: string, external: boolean): boolean => {
    // 外部模块、虚拟模块以及带查询串/片段的子模块（如 Vue SFC `?vue&type=...`、资源查询）
    // 仍交由 Rollup 与对应插件声明副作用语义，不在此改写。
    if (external || id.startsWith('\0') || id.includes('?') || id.includes('#')) {
      return true;
    }
    if (!path.isAbsolute(id)) {
      return true;
    }
    const matcher = resolveMatcherForDirectory(path.dirname(id));
    return matcher ? matcher(id) : true;
  };
}

function readNearestManifest(directory: string): PackageManifestSummary | null {
  const packageJsonPath = path.join(directory, 'package.json');
  if (!fs.existsSync(packageJsonPath) || !fs.statSync(packageJsonPath).isFile()) {
    return null;
  }
  const raw = fs.readFileSync(packageJsonPath, 'utf8').replace(/^\uFEFF/u, '');
  const parsed: unknown = JSON.parse(raw);
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return null;
  }
  const name = 'name' in parsed && typeof parsed.name === 'string' && parsed.name.length > 0
    ? parsed.name
    : undefined;
  const sideEffects = 'sideEffects' in parsed
    && (typeof parsed.sideEffects === 'boolean' || Array.isArray(parsed.sideEffects))
    ? parsed.sideEffects
    : undefined;
  return { name, sideEffects };
}

function compileSideEffectsMatcher(
  sideEffects: boolean | readonly unknown[],
  packageDirectory: string,
): PackageSideEffectsMatcher | null {
  if (typeof sideEffects === 'boolean') {
    return () => sideEffects;
  }
  if (sideEffects.length === 0) {
    return () => false;
  }
  const patterns: string[] = [];
  for (const entry of sideEffects) {
    if (typeof entry !== 'string') {
      return null;
    }
    // 与 Vite loadPackageData 保持一致：不含路径分隔符的通配符（如 "*.css"）匹配包内任意子目录。
    patterns.push(entry.includes('/') ? entry : `**/${entry}`);
  }
  return createFilter(patterns, null, { resolve: normalizePath(packageDirectory) });
}

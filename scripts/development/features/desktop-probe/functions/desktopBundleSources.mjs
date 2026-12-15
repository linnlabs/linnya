/** Renderer 由探针自带的 Vite 实时提供；进入主进程、Preload、Backend 或 Worker 的源码才需要重建。 */
const rendererOnly = [
  /\.(vue|css|md|png|svg|jpe?g|webp)$/,
  /\.(test|spec)\.[cm]?[jt]sx?$/,
  /(^|\/)(acceptance|__tests__|renderer|docs)\//,
  /^packages\/renderer-ui\//,
];

/**
 * 插件的磁盘产物（出图 Worker、插件界面、Backend 与 CLI）会把 .vue、.css、HTML、图片、
 * src/renderer 与依赖的共享包一起打进 dist，不能沿用主进程那套“排除 renderer 与样式”的过滤。
 * 只排除文档、测试与 dist 产物目录，其余源码变化都触发重建。
 */
const nonPluginBundleSources = [
  /\.md$/,
  /\.(test|spec)\.[cm]?[jt]sx?$/,
  /(^|\/)(acceptance|__tests__|__integration-tests__|docs|dist)\//,
];

/**
 * 依赖也会打进 main / backend / 插件产物：升级或重装（例如 `@linnlabs/linnkit` 换版本）后必须重建。
 * pnpm 每次安装都会改写这两个文件。
 */
export const dependencyInstallMarkers = ['pnpm-lock.yaml', 'node_modules/.modules.yaml'];

export function feedsDesktopBundle(path) {
  return !rendererOnly.some(pattern => pattern.test(path));
}

export function feedsPluginBundle(path) {
  return !nonPluginBundleSources.some(pattern => pattern.test(path));
}

/**
 * 按包依赖关系展开插件直接或间接依赖的工作区共享包目录（相对仓库根，POSIX 分隔）。
 * 共享包里改样式或逻辑（例如 markdown-document-core/src/style.css）时，消费它的插件产物同样过期。
 */
export function resolveWorkspaceDependencyDirs(directDependencyNames, workspacePackages) {
  const visitedNames = new Set();
  const directories = new Set();
  const queue = [...directDependencyNames];
  while (queue.length > 0) {
    const name = queue.shift();
    if (!name || visitedNames.has(name)) continue;
    visitedNames.add(name);
    const pkg = workspacePackages.get(name);
    if (!pkg) continue;
    directories.add(pkg.dir);
    for (const dependency of pkg.dependencies) {
      if (!visitedNames.has(dependency)) queue.push(dependency);
    }
  }
  return [...directories].sort();
}

/** 产物里最旧的一份决定是否过期：只重建了 main 而漏掉 backend 时同样判过期。 */
export function judgeBuildFreshness(outputs, sources) {
  const missing = outputs.find(output => output.mtimeMs === undefined);
  if (missing) return { stale: true, reason: `缺少 ${missing.path}` };
  const oldest = outputs.reduce((left, right) => (right.mtimeMs < left.mtimeMs ? right : left));
  const newest = sources.reduce((left, right) => (right.mtimeMs > left.mtimeMs ? right : left), { mtimeMs: 0 });
  return newest.mtimeMs > oldest.mtimeMs
    ? { stale: true, reason: `${newest.path} 比 ${oldest.path} 新` }
    : { stale: false };
}

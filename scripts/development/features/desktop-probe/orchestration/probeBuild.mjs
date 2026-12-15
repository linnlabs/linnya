import { spawn } from 'node:child_process';
import { desktopStartupBundles } from '../../../../build/definitions/desktopDistOutputs.mjs';
import { listGitFiles } from '../../../../source-analysis/listGitFiles.mjs';
import { closeSync, existsSync, openSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { discoverWorkspaceDiskBackendPlugins } from '../../plugin-backend-composition/functions/discoverWorkspaceDiskBackendPlugins.mjs';
import { join, relative } from 'node:path';
import { ProbeError, repoRoot } from '../definitions/probeContract.mjs';
import {
  dependencyInstallMarkers,
  feedsDesktopBundle,
  feedsPluginBundle,
  judgeBuildFreshness,
  resolveWorkspaceDependencyDirs,
} from '../functions/desktopBundleSources.mjs';
import { instancesRoot, withLifecycleLock } from '../infrastructure/instanceStore.mjs';

const buildLog = join(instancesRoot, 'build.log');
/** 构建锁内单次构建的上限；调用探针的脚本给 up / restart 的进程上限不能比它短。 */
export const buildTimeoutMs = 10 * 60_000;
const bundledPluginRefreshHint = 'pnpm run package:plugins:official && pnpm run prepare:extra-resources';
/** 插件构建会引用共享外置表、样式清单插件及部分后端 SDK 入口，改动它们时插件产物同样需要重建。 */
const sharedPluginBuildInputs = [
  'packages/plugins/build',
  'packages/plugins/rendererHostExternalMap.mjs',
  'src/plugin-sdk/backend',
];

function mtime(root, path) {
  return statSync(join(root, path), { throwIfNoEntry: false })?.mtimeMs;
}

function readPackageJson(packageDir) {
  const packageJsonPath = join(packageDir, 'package.json');
  if (!existsSync(packageJsonPath)) return null;
  return JSON.parse(readFileSync(packageJsonPath, 'utf8'));
}

function readDependencyNames(packageJson) {
  const names = new Set();
  for (const field of ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies']) {
    const record = packageJson?.[field];
    if (record && typeof record === 'object' && !Array.isArray(record)) {
      for (const name of Object.keys(record)) names.add(name);
    }
  }
  return [...names];
}

function readWorkspacePackages(root) {
  const packages = new Map();
  for (const parent of [join(root, 'packages'), join(root, 'packages', 'plugins')]) {
    if (!existsSync(parent)) continue;
    for (const entry of readdirSync(parent, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const packageDir = join(parent, entry.name);
      const packageJson = readPackageJson(packageDir);
      const name = typeof packageJson?.name === 'string' ? packageJson.name.trim() : '';
      if (!name) continue;
      packages.set(name, {
        dir: relative(root, packageDir).replaceAll('\\', '/'),
        dependencies: readDependencyNames(packageJson),
      });
    }
  }
  return packages;
}

function matchesPathOrDir(filePath, target) {
  return filePath === target || filePath.startsWith(`${target}/`);
}

function collectPluginSources(root, plugin, allGitFiles, workspacePackages, mtimeOf) {
  const packagePath = relative(root, plugin.packageDir).replaceAll('\\', '/');
  const directDependencies = readDependencyNames(readPackageJson(plugin.packageDir));
  const dependencyDirs = resolveWorkspaceDependencyDirs(directDependencies, workspacePackages);
  const inputRoots = [packagePath, ...dependencyDirs, ...sharedPluginBuildInputs];
  const sourcePaths = allGitFiles.filter(
    filePath => inputRoots.some(target => matchesPathOrDir(filePath, target)) && feedsPluginBundle(filePath),
  );
  return [...sourcePaths, ...dependencyInstallMarkers].map(path => ({
    path,
    mtimeMs: mtimeOf(path) ?? 0,
  }));
}

function pluginOutputFreshness(root, plugin, outputRoot, outputPrefix, sources, mtimeOf) {
  const outputs = plugin.requiredOutputs.map(outputPath => ({
    path: `${outputPrefix}/${outputPath}`,
    mtimeMs: mtimeOf(relative(root, join(outputRoot, outputPath))),
  }));
  const missing = outputs.find(output => output.mtimeMs === undefined);
  if (missing) {
    return { stale: true, reason: `缺少 ${missing.path}` };
  }
  return judgeBuildFreshness(outputs, sources);
}

/**
 * Headless Node 运行时与主 bundle 由同一次开发构建生成，却是独立的产物面：下载中断时
 * main / preload / backend 已经写入磁盘，只剩 runtime-manifest.json 没有落盘，
 * 再次启动会因清单 ENOENT 直接失败。prepare 会复用已校验的运行时且不改写清单 mtime，
 * 所以这里只判断清单是否存在，不能交给 judgeBuildFreshness 参与时间比较。
 */
function headlessNodeRuntimeFreshness(root) {
  const manifestPath = `extraResources/headless-node-runtime/${process.platform}/${process.arch}/runtime-manifest.json`;
  return existsSync(join(root, manifestPath))
    ? { stale: false }
    : { stale: true, reason: `缺少 Headless Node 运行时清单 ${manifestPath}` };
}

export function buildFreshness(root = repoRoot, { requireBundledPlugins = false } = {}) {
  const plugins = discoverWorkspaceDiskBackendPlugins(root);
  const allGitFiles = listGitFiles(['--cached', '--others', '--exclude-standard', '--', 'src', 'packages'], { cwd: root });
  const workspacePackages = readWorkspacePackages(root);
  const mtimeCache = new Map();
  const mtimeOf = filePath => {
    if (!mtimeCache.has(filePath)) mtimeCache.set(filePath, mtime(root, filePath));
    return mtimeCache.get(filePath);
  };

  // 没有声明产物的开发插件不参与这项检查；不能把空数组交给 judgeBuildFreshness（需要最旧产物作基准）。
  const checkedPlugins = plugins
    .filter(plugin => (plugin.requiredOutputs ?? []).length > 0)
    .map(plugin => ({
      plugin,
      sources: collectPluginSources(root, plugin, allGitFiles, workspacePackages, mtimeOf),
    }));

  // 先检查全部插件的工作区 dist（开发模式 backend、出图 Worker 与插件界面从这里加载），
  // 再检查随包副本 extraResources/plugins，保证两面同时过期时先完成工作区重建再刷新随包副本。
  for (const { plugin, sources } of checkedPlugins) {
    const workspaceFreshness = pluginOutputFreshness(root, plugin, plugin.packageDir, plugin.pluginId, sources, mtimeOf);
    if (workspaceFreshness.stale) {
      return {
        ...workspaceFreshness,
        reason: `插件 ${plugin.pluginId} ${workspaceFreshness.reason.replace(
          `缺少 ${plugin.pluginId}/`,
          '缺少 ',
        )}`,
      };
    }
  }

  for (const { plugin, sources } of checkedPlugins) {
    // extraResources 是 seed 和“从随包重装”的来源，不是开发模式 backend 的加载源。
    // 仍单独检查它，避免探针在随包副本过期时误把旧 artifact 带入验收流程。
    const bundledRoot = join(root, 'extraResources', 'plugins', plugin.pluginId);
    if (!existsSync(bundledRoot)) continue;
    const bundledFreshness = pluginOutputFreshness(
      root,
      plugin,
      bundledRoot,
      `extraResources/plugins/${plugin.pluginId}`,
      sources,
      mtimeOf,
    );
    if (bundledFreshness.stale) {
      return {
        ...bundledFreshness,
        kind: 'bundled',
        hint: bundledPluginRefreshHint,
      };
    }
  }

  // 随包模式从 extraResources/plugins 装配插件。整个目录缺失时 Desktop 只会少掉随包插件，
  // 旧资料里的插件随后因不在可信装配清单而让启动失败，探针只能等到 Renderer 超时；这里先生成。
  if (requireBundledPlugins && !process.env.LINNYA_PROBE_BUNDLED_PLUGIN_ROOT
    && !existsSync(join(root, 'extraResources', 'plugins'))) {
    return { stale: true, kind: 'bundled', reason: '缺少 extraResources/plugins', hint: bundledPluginRefreshHint };
  }
  const sources = [
    ...allGitFiles.filter(path => feedsDesktopBundle(path)),
    ...dependencyInstallMarkers,
  ].map(path => ({ path, mtimeMs: mtimeOf(path) ?? 0 }));
  const desktopFreshness = judgeBuildFreshness(
    desktopStartupBundles.map(({ output }) => ({ path: output, mtimeMs: mtimeOf(output) })), sources,
  );
  if (desktopFreshness.stale) return desktopFreshness;
  // 主产物齐全也可能启动失败：运行时下载中断只留下没有清单的上一次构建结果。
  return headlessNodeRuntimeFreshness(root);
}

function runBuild() {
  const fd = openSync(buildLog, 'w', 0o600);
  try {
    const child = spawn('pnpm', ['run', 'dev:electron', '--build-only'], { cwd: repoRoot, stdio: ['ignore', fd, fd] });
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => child.kill('SIGTERM'), buildTimeoutMs);
      child.once('error', reject);
      child.once('exit', (code, signal) => {
        clearTimeout(timer);
        if (code === 0) resolve();
        else reject(new ProbeError('BUILD_FAILED', `开发构建失败：${code ?? signal}`, buildLog));
      });
    });
  } finally {
    closeSync(fd);
  }
}

function runCommand(command, args, fd) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd: repoRoot, stdio: ['ignore', fd, fd] });
    child.once('error', reject);
    child.once('exit', (code, signal) => {
      if (code === 0) resolve();
      else reject(new ProbeError('BUILD_FAILED', `${command} ${args.join(' ')} 失败：${code ?? signal}`, buildLog));
    });
  });
}

async function runBundledPluginRefresh() {
  const fd = openSync(buildLog, 'w', 0o600);
  try {
    await runCommand('pnpm', ['run', 'package:plugins:official'], fd);
    await runCommand('pnpm', ['run', 'prepare:extra-resources'], fd);
  } finally {
    closeSync(fd);
  }
}

/**
 * 产物过期时直接重建；随包插件会重新生成完整官方集合，省去“启动超时 → 查日志 → 手工构建 → 重启”这一轮。
 * 多个实例同时启动只构建一次：拿到构建锁后重新判断。
 */
export async function ensureFreshBuild({
  root = repoRoot,
  buildLock = join(instancesRoot, 'build'),
  build = true,
  requireBundledPlugins = false,
  runBuildCommand = runBuild,
  refreshBundledPlugins = runBundledPluginRefresh,
} = {}) {
  const freshnessOf = () => buildFreshness(root, { requireBundledPlugins });
  const first = freshnessOf();
  if (!first.stale) return { rebuilt: false };
  if (!build && first.kind === 'bundled') {
    throw new ProbeError('BUILD_STALE', `随包插件产物已过期：${first.reason}`, first.hint);
  }
  if (!build) {
    throw new ProbeError('BUILD_STALE', `开发产物已过期：${first.reason}`, '去掉 --no-build 让探针自动构建，或先运行 pnpm run dev:electron --build-only');
  }
  return withLifecycleLock(buildLock, async () => {
    const current = freshnessOf();
    if (!current.stale) return { rebuilt: false, waitedForOtherBuild: true };
    const started = Date.now();
    let next = current;
    let bundledPluginsRefreshed = false;
    // workspace 构建与随包副本是两个独立产物面。源码变化时两边可能同时过期，
    // 所以每完成一个阶段都重新判断，不能把第二个过期面留给下一次 probe up。
    for (let attempt = 0; next.stale; attempt += 1) {
      if (attempt >= 3) {
        throw new ProbeError('BUILD_STALE', `多次刷新后产物仍过期：${next.reason}`, next.kind === 'bundled' ? next.hint : buildLog);
      }
      if (next.kind === 'bundled') {
        await refreshBundledPlugins();
        bundledPluginsRefreshed = true;
      } else {
        await runBuildCommand();
      }
      next = freshnessOf();
    }
    return {
      rebuilt: true,
      reason: current.reason,
      buildMs: Date.now() - started,
      log: buildLog,
      ...(bundledPluginsRefreshed ? { bundledPluginsRefreshed: true } : {}),
    };
  }, { timeoutMs: buildTimeoutMs });
}

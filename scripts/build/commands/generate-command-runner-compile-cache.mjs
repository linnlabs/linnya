import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
const {
  readHeadlessNodeRuntimeCatalog,
  resolveHeadlessNodeRuntimeTarget,
} = require('../headless-node-runtime/definitions/headless-node-runtime-catalog.cjs');
const {
  assertDirectoryTreeReadOnly,
  lockDirectoryTreeReadOnly,
  unlockDirectoryTreeWritable,
} = require('./command-runner-compile-cache-utils.cjs');

export const COMMAND_RUNNER_COMPILE_CACHE_DIR_NAME = 'compile-cache';
export const COMMAND_RUNNER_COMPILE_CACHE_MANIFEST_FILE_NAME = 'compile-cache-manifest.json';
const WARMUP_ARGUMENT = '--compile-cache-warmup';

const DEFAULT_REPOSITORY_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  '..',
  '..',
);

function sha256Hex(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

function createCleanNodeEnv(extraEnvironment) {
  const env = {};
  if (process.env.PATH) env.PATH = process.env.PATH;
  if (process.env.SystemRoot) env.SystemRoot = process.env.SystemRoot;
  if (process.env.SYSTEMROOT) env.SYSTEMROOT = process.env.SYSTEMROOT;
  return { ...env, ...extraEnvironment };
}

function resolveBundledHeadlessNode(input) {
  if (input.nodeExecutablePath) {
    const resolved = path.resolve(input.nodeExecutablePath);
    if (!fs.existsSync(resolved)) {
      throw new Error(`Configured Node executable does not exist: ${resolved}`);
    }
    const versionOutput = execFileSync(resolved, ['--version'], {
      encoding: 'utf8',
      env: createCleanNodeEnv({}),
      windowsHide: true,
    }).trim();
    return {
      executablePath: fs.realpathSync(resolved),
      nodeVersion: versionOutput.replace(/^v/u, ''),
    };
  }

  const catalog = readHeadlessNodeRuntimeCatalog();
  const target = resolveHeadlessNodeRuntimeTarget(
    catalog,
    input.targetPlatform,
    input.targetArchitecture,
  );
  const runtimeDir = path.join(
    input.repositoryRoot,
    'extraResources',
    'headless-node-runtime',
    target.platform,
    target.architecture,
  );
  const executablePath = path.join(runtimeDir, target.executableRelativePath);
  const manifestPath = path.join(runtimeDir, 'runtime-manifest.json');
  if (!fs.existsSync(executablePath) || !fs.existsSync(manifestPath)) {
    return undefined;
  }
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  if (
    manifest?.schema_version !== 1
    || manifest?.runtime_id !== catalog.runtimeId
    || manifest?.node_version !== catalog.nodeVersion
    || manifest?.platform !== target.platform
    || manifest?.architecture !== target.architecture
  ) {
    throw new Error(`Prepared Headless Node manifest mismatch: ${manifestPath}`);
  }
  const actualVersion = execFileSync(executablePath, ['--version'], {
    encoding: 'utf8',
    env: createCleanNodeEnv({}),
    windowsHide: true,
  }).trim();
  if (actualVersion !== `v${catalog.nodeVersion}`) {
    throw new Error(
      `Prepared Headless Node version mismatch: expected=v${catalog.nodeVersion} actual=${actualVersion}`,
    );
  }
  return {
    executablePath: fs.realpathSync(executablePath),
    nodeVersion: catalog.nodeVersion,
  };
}

function collectCacheFiles(baseDirectory, currentDirectory, results = []) {
  for (const entry of fs.readdirSync(currentDirectory, { withFileTypes: true })) {
    const entryPath = path.join(currentDirectory, entry.name);
    if (entry.isDirectory()) {
      collectCacheFiles(baseDirectory, entryPath, results);
    } else if (entry.isFile()) {
      const bytes = fs.readFileSync(entryPath);
      results.push({
        path: path.relative(baseDirectory, entryPath).split(path.sep).join('/'),
        size_bytes: bytes.byteLength,
        sha256: sha256Hex(bytes),
      });
    }
  }
  return results.sort((left, right) => left.path.localeCompare(right.path));
}

/**
 * 构建期使用随包 Headless Node 24.18.1 为目标平台的 command runner bundle 预生成
 * `portable: true` V8 编译缓存，并在写完 manifest 后锁定为只读（POSIX 0555/0444）。
 *
 * 绝不使用系统临时目录 `/tmp` 或 `$TMPDIR`；跨平台目标或尚未准备随包 Node 的本地开发态
 * 默认优雅跳过（生产打包可通过 `requireBundledNode: true` 强制失败）。
 */
export function generateCommandRunnerCompileCache(options = {}) {
  const repositoryRoot = path.resolve(options.repositoryRoot ?? DEFAULT_REPOSITORY_ROOT);
  const commandsOutputDir = path.resolve(
    options.commandsOutputDir ?? path.join(repositoryRoot, 'dist', 'main', 'commands'),
  );
  const targetPlatform = options.targetPlatform
    ?? process.env.LINNYA_BUILD_TARGET_PLATFORM
    ?? process.platform;
  const targetArchitecture = options.targetArchitecture
    ?? process.env.LINNYA_BUILD_TARGET_ARCH
    ?? process.arch;
  const requireBundledNode = options.requireBundledNode === true;
  const log = options.log ?? (message => process.stdout.write(`${message}\n`));

  if (targetPlatform !== 'darwin' && targetPlatform !== 'win32') {
    log(
      `[command-runner-compile-cache] skipping unsupported platform target ${targetPlatform}/${targetArchitecture}`,
    );
    return Object.freeze({ status: 'skipped', reason: 'unsupported-platform' });
  }

  if (targetPlatform !== process.platform || targetArchitecture !== process.arch) {
    log(
      `[command-runner-compile-cache] skipping cross-platform target ${targetPlatform}/${targetArchitecture} `
      + `on host ${process.platform}/${process.arch}`,
    );
    return Object.freeze({ status: 'skipped', reason: 'cross-platform-host' });
  }

  const bundledNode = resolveBundledHeadlessNode({
    repositoryRoot,
    targetPlatform,
    targetArchitecture,
    nodeExecutablePath: options.nodeExecutablePath,
  });
  if (!bundledNode) {
    const message = `[command-runner-compile-cache] bundled Headless Node for ${targetPlatform}/${targetArchitecture} is not prepared`;
    if (requireBundledNode) {
      throw new Error(`${message}; run pnpm run prepare:headless-node-runtime first`);
    }
    log(`${message}; skipping compile cache generation`);
    return Object.freeze({ status: 'skipped', reason: 'bundled-node-absent' });
  }

  const runnerFileName = `commandRunnerProcess.${targetPlatform}.cjs`;
  const rawRunnerBundlePath = path.join(commandsOutputDir, runnerFileName);
  if (!fs.existsSync(rawRunnerBundlePath)) {
    throw new Error(`Command runner bundle does not exist: ${rawRunnerBundlePath}`);
  }
  const runnerBundlePath = fs.realpathSync(rawRunnerBundlePath);
  const runnerBytes = fs.readFileSync(runnerBundlePath);
  const runnerSha256 = sha256Hex(runnerBytes);

  const compileCacheRoot = path.join(commandsOutputDir, COMMAND_RUNNER_COMPILE_CACHE_DIR_NAME);
  const targetCacheDir = path.join(compileCacheRoot, `${targetPlatform}-${targetArchitecture}`);
  unlockDirectoryTreeWritable(targetCacheDir);
  fs.rmSync(targetCacheDir, { recursive: true, force: true });
  fs.mkdirSync(targetCacheDir, { recursive: true, mode: 0o755 });
  const realTargetCacheDir = fs.realpathSync(targetCacheDir);

  execFileSync(bundledNode.executablePath, [runnerBundlePath, WARMUP_ARGUMENT], {
    cwd: commandsOutputDir,
    env: createCleanNodeEnv({
      NODE_COMPILE_CACHE: realTargetCacheDir,
      NODE_COMPILE_CACHE_PORTABLE: '1',
    }),
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });

  const subdirs = fs.readdirSync(realTargetCacheDir, { withFileTypes: true })
    .filter(entry => entry.isDirectory())
    .map(entry => entry.name)
    .sort();
  if (subdirs.length !== 1) {
    throw new Error(
      `Expected exactly one compile cache subdirectory in ${realTargetCacheDir}, found ${subdirs.length}`,
    );
  }
  const cacheSubdirectory = subdirs[0];
  const cacheFiles = collectCacheFiles(
    realTargetCacheDir,
    path.join(realTargetCacheDir, cacheSubdirectory),
  );
  if (cacheFiles.length === 0) {
    throw new Error(`No V8 compile cache files were produced in ${realTargetCacheDir}`);
  }

  const manifest = {
    schema_version: 1,
    node_version: bundledNode.nodeVersion,
    platform: targetPlatform,
    architecture: targetArchitecture,
    runner_file_name: runnerFileName,
    runner_sha256: runnerSha256,
    portable: true,
    cache_subdirectory: cacheSubdirectory,
    cache_files: cacheFiles,
  };
  fs.writeFileSync(
    path.join(realTargetCacheDir, COMMAND_RUNNER_COMPILE_CACHE_MANIFEST_FILE_NAME),
    `${JSON.stringify(manifest, null, 2)}\n`,
    { encoding: 'utf8', mode: 0o644 },
  );

  lockDirectoryTreeReadOnly(realTargetCacheDir);
  assertDirectoryTreeReadOnly(realTargetCacheDir);

  // 构建期立即用只读目录复验一次 `NODE_DEBUG_NATIVE=COMPILE_CACHE` 命中，确保零写入、零报错。
  const verifyResult = spawnSync(
    bundledNode.executablePath,
    [runnerBundlePath, WARMUP_ARGUMENT],
    {
      cwd: commandsOutputDir,
      env: createCleanNodeEnv({
        NODE_COMPILE_CACHE: realTargetCacheDir,
        NODE_COMPILE_CACHE_PORTABLE: '1',
        NODE_DEBUG_NATIVE: 'COMPILE_CACHE',
      }),
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    },
  );
  if (verifyResult.error || verifyResult.status !== 0) {
    throw new Error(
      `Read-only compile cache verification failed: `
      + `${verifyResult.error?.message ?? verifyResult.stderr ?? String(verifyResult.status)}`,
    );
  }
  const verifyStderr = verifyResult.stderr ?? '';
  if (
    !verifyStderr.includes('was accepted')
    || !verifyStderr.includes('skip persisting')
    || verifyStderr.includes('permission denied')
  ) {
    throw new Error(
      `Read-only compile cache did not hit cleanly during self-verification:\n${verifyStderr}`,
    );
  }
  const totalBytes = cacheFiles.reduce((sum, entry) => sum + entry.size_bytes, 0);
  log(
    `[command-runner-compile-cache] generated read-only portable cache for `
    + `${targetPlatform}/${targetArchitecture} (node=v${bundledNode.nodeVersion}, `
    + `files=${cacheFiles.length}, bytes=${totalBytes})`,
  );
  return Object.freeze({
    status: 'generated',
    cacheDirectory: realTargetCacheDir,
    manifest,
    totalBytes,
  });
}

function runCli() {
  const requireBundledNode = process.argv.includes('--require-bundled-node')
    || process.env.LINNYA_REQUIRE_COMMAND_RUNNER_COMPILE_CACHE === '1';
  generateCommandRunnerCompileCache({ requireBundledNode });
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    runCli();
  } catch (error) {
    process.stderr.write(
      `[command-runner-compile-cache] failed: ${error instanceof Error ? error.message : String(error)}\n`,
    );
    process.exitCode = 1;
  }
}

const { createHash } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const {
  assertDirectoryTreeReadOnly,
  lockDirectoryTreeReadOnly,
} = require('./command-runner-compile-cache-utils.cjs');

const COMPILE_CACHE_DIR_NAME = 'compile-cache';
const MANIFEST_FILE_NAME = 'compile-cache-manifest.json';

const ARCHITECTURES = new Map([
  [1, 'x64'],
  [3, 'arm64'],
  ['x64', 'x64'],
  ['arm64', 'arm64'],
]);

function sha256Hex(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

function resolvePackagedCommandsDirectory(context) {
  if (context.electronPlatformName === 'darwin') {
    const productFilename = context.packager?.appInfo?.productFilename;
    if (typeof productFilename !== 'string' || productFilename.length === 0) {
      throw new Error('electron-builder product filename is required for macOS afterPack');
    }
    return path.join(
      context.appOutDir,
      `${productFilename}.app`,
      'Contents/Resources/app.asar.unpacked/dist/main/commands',
    );
  }
  if (context.electronPlatformName === 'win32') {
    return path.join(
      context.appOutDir,
      'resources/app.asar.unpacked/dist/main/commands',
    );
  }
  return undefined;
}

function verifyPackagedCompileCache(commandsDirectory, targetCacheDir, platform, architecture) {
  const manifestPath = path.join(targetCacheDir, MANIFEST_FILE_NAME);
  if (!fs.existsSync(manifestPath)) {
    throw new Error(`Packaged command runner compile cache is missing manifest: ${manifestPath}`);
  }
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const expectedRunnerFileName = `commandRunnerProcess.${platform}.cjs`;
  if (
    manifest?.schema_version !== 1
    || manifest?.portable !== true
    || manifest?.platform !== platform
    || manifest?.architecture !== architecture
    || manifest?.runner_file_name !== expectedRunnerFileName
    || typeof manifest?.runner_sha256 !== 'string'
    || typeof manifest?.cache_subdirectory !== 'string'
    || !Array.isArray(manifest?.cache_files)
    || manifest.cache_files.length === 0
  ) {
    throw new Error(`Packaged command runner compile cache manifest is invalid: ${manifestPath}`);
  }
  const runnerPath = path.join(commandsDirectory, expectedRunnerFileName);
  const actualRunnerSha256 = sha256Hex(fs.readFileSync(runnerPath));
  if (actualRunnerSha256 !== manifest.runner_sha256) {
    throw new Error(
      `Packaged command runner bundle SHA-256 mismatch with compile cache manifest: `
      + `expected=${manifest.runner_sha256} actual=${actualRunnerSha256}`,
    );
  }
  for (const file of manifest.cache_files) {
    const filePath = path.join(targetCacheDir, file.path);
    const bytes = fs.readFileSync(filePath);
    if (bytes.byteLength !== file.size_bytes || sha256Hex(bytes) !== file.sha256) {
      throw new Error(`Packaged command runner compile cache file integrity mismatch: ${filePath}`);
    }
  }
}

/**
 * electron-builder `afterPack` 钩子（运行于 `app.asar.unpacked` 解包之后、`codesign` 之前）：
 * `@electron/asar` 解包时使用默认目录 umask（0755），因此必须在签名前重新把随包
 * `dist/main/commands/compile-cache/<platform>-<arch>` 目录树锁定为只读（POSIX 0555/0444）
 * 并核对 manifest 与 runner bundle SHA-256。
 */
function createAfterPackCommandRunnerCompileCacheHook({
  hostPlatform = process.platform,
  hostArchitecture = process.arch,
  requireCompileCache = false,
} = {}) {
  return async function afterPackCommandRunnerCompileCache(context) {
    const platform = context?.electronPlatformName;
    if (platform !== 'darwin' && platform !== 'win32') return;
    const architecture = ARCHITECTURES.get(context.arch) ?? (platform === 'darwin' ? 'arm64' : 'x64');
    const commandsDirectory = resolvePackagedCommandsDirectory(context);
    if (!commandsDirectory) return;

    const targetCacheDir = path.join(
      commandsDirectory,
      COMPILE_CACHE_DIR_NAME,
      `${platform}-${architecture}`,
    );
    if (!fs.existsSync(targetCacheDir)) {
      if (requireCompileCache && hostPlatform === platform && hostArchitecture === architecture) {
        throw new Error(`Packaged command runner compile cache is missing: ${targetCacheDir}`);
      }
      return;
    }

    verifyPackagedCompileCache(commandsDirectory, targetCacheDir, platform, architecture);
    lockDirectoryTreeReadOnly(targetCacheDir);
    assertDirectoryTreeReadOnly(targetCacheDir);
  };
}

module.exports = createAfterPackCommandRunnerCompileCacheHook();
module.exports.createAfterPackCommandRunnerCompileCacheHook =
  createAfterPackCommandRunnerCompileCacheHook;

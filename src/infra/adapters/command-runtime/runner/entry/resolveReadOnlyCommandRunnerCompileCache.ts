import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const COMMAND_RUNNER_COMPILE_CACHE_DIR_NAME = 'compile-cache';
export const COMMAND_RUNNER_COMPILE_CACHE_MANIFEST_FILE_NAME = 'compile-cache-manifest.json';

interface CommandRunnerCompileCacheManifestFile {
  readonly path: string;
  readonly size_bytes: number;
  readonly sha256: string;
}

export interface CommandRunnerCompileCacheManifestV1 {
  readonly schema_version: 1;
  readonly node_version: string;
  readonly platform: 'darwin' | 'win32';
  readonly architecture: string;
  readonly runner_file_name: string;
  readonly runner_sha256: string;
  readonly portable: true;
  readonly cache_subdirectory: string;
  readonly cache_files: readonly CommandRunnerCompileCacheManifestFile[];
}

function tryRealpathSync(filePath: string): string {
  try {
    return fs.realpathSync(filePath);
  } catch {
    return filePath;
  }
}

function isPosixReadOnly(mode: number): boolean {
  return process.platform === 'win32' || (mode & 0o222) === 0;
}

function isSafeSingleSegment(segment: unknown): segment is string {
  return typeof segment === 'string'
    && segment.length > 0
    && segment !== '.'
    && segment !== '..'
    && !segment.includes('/')
    && !segment.includes('\\')
    && !segment.includes('\0');
}

function sha256Hex(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex');
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseCompileCacheManifest(value: unknown): CommandRunnerCompileCacheManifestV1 | undefined {
  if (!isRecord(value)) return undefined;
  if (
    value.schema_version !== 1
    || typeof value.node_version !== 'string'
    || value.node_version.length === 0
    || (value.platform !== 'darwin' && value.platform !== 'win32')
    || typeof value.architecture !== 'string'
    || value.architecture.length === 0
    || !isSafeSingleSegment(value.runner_file_name)
    || typeof value.runner_sha256 !== 'string'
    || !/^[a-f0-9]{64}$/u.test(value.runner_sha256)
    || value.portable !== true
    || !isSafeSingleSegment(value.cache_subdirectory)
    || !Array.isArray(value.cache_files)
    || value.cache_files.length === 0
  ) {
    return undefined;
  }
  const cacheFiles: CommandRunnerCompileCacheManifestFile[] = [];
  for (const entry of value.cache_files) {
    if (
      !isRecord(entry)
      || typeof entry.path !== 'string'
      || entry.path.length === 0
      || path.isAbsolute(entry.path)
      || entry.path.split(/[\\/]/u).some(part => !isSafeSingleSegment(part))
      || typeof entry.size_bytes !== 'number'
      || !Number.isSafeInteger(entry.size_bytes)
      || entry.size_bytes <= 0
      || typeof entry.sha256 !== 'string'
      || !/^[a-f0-9]{64}$/u.test(entry.sha256)
    ) {
      return undefined;
    }
    cacheFiles.push({
      path: entry.path,
      size_bytes: entry.size_bytes,
      sha256: entry.sha256,
    });
  }
  return Object.freeze({
    schema_version: 1,
    node_version: value.node_version,
    platform: value.platform,
    architecture: value.architecture,
    runner_file_name: value.runner_file_name,
    runner_sha256: value.runner_sha256,
    portable: true,
    cache_subdirectory: value.cache_subdirectory,
    cache_files: Object.freeze(cacheFiles),
  });
}

/**
 * 若存在与当前平台匹配的独立 runner bundle（`commandRunnerProcess.<platform>.cjs`），
 * 直接解析并 realpath 化该路径，避免运行时经过额外分发层，同时保证与构建期
 * `portable: true` 编译缓存的相对路径完全一致。
 */
export function resolvePlatformCommandRunnerBundlePath(input: {
  readonly runnerPath: string;
  readonly platform: 'darwin' | 'win32';
}): string {
  if (path.basename(input.runnerPath) === 'commandRunnerProcess.cjs') {
    const platformCandidate = path.join(
      path.dirname(input.runnerPath),
      `commandRunnerProcess.${input.platform}.cjs`,
    );
    if (fs.existsSync(platformCandidate)) {
      return tryRealpathSync(platformCandidate);
    }
  }
  return fs.existsSync(input.runnerPath)
    ? tryRealpathSync(input.runnerPath)
    : input.runnerPath;
}

/**
 * 解析并校验构建期预生成的只读 `portable: true` 编译缓存目录。
 *
 * 安全红线：
 * - 绝不回退到 `/tmp`、`$TMPDIR` 或任何运行时可写目录；
 * - POSIX 平台严格校验缓存目录、版本子目录与缓存文件均无写权限位（`mode & 0o222 === 0`）；
 * - 携带 `compile-cache-manifest.json` 时校验平台、架构与当前 runner bundle SHA-256，
 *   应用升级或重建后旧缓存自动失效并无感回退到正常编译，不写盘、不抛错。
 */
export function resolveReadOnlyCommandRunnerCompileCacheDirectory(input: {
  readonly runnerPath: string;
  readonly platform: 'darwin' | 'win32';
  readonly architecture?: string;
  readonly explicitDirectory?: string;
}): string | undefined {
  const architecture = input.architecture ?? process.arch;
  if (input.explicitDirectory === undefined && input.platform !== process.platform) {
    return undefined;
  }
  const candidateDirectory = input.explicitDirectory
    ?? path.join(
      path.dirname(input.runnerPath),
      COMMAND_RUNNER_COMPILE_CACHE_DIR_NAME,
      `${input.platform}-${architecture}`,
    );

  let realCacheDirectory: string;
  let cacheDirectoryStat: fs.Stats;
  try {
    realCacheDirectory = fs.realpathSync(candidateDirectory);
    cacheDirectoryStat = fs.statSync(realCacheDirectory);
  } catch {
    return undefined;
  }
  if (!cacheDirectoryStat.isDirectory() || !isPosixReadOnly(cacheDirectoryStat.mode)) {
    return undefined;
  }

  const manifestPath = path.join(
    realCacheDirectory,
    COMMAND_RUNNER_COMPILE_CACHE_MANIFEST_FILE_NAME,
  );
  let rawManifestBytes: Buffer | undefined;
  try {
    const manifestStat = fs.statSync(manifestPath);
    if (!manifestStat.isFile() || !isPosixReadOnly(manifestStat.mode)) {
      return undefined;
    }
    rawManifestBytes = fs.readFileSync(manifestPath);
  } catch (error: unknown) {
    const code = isRecord(error) ? error.code : undefined;
    // 自动发现的随包目录必须携带完整 manifest；显式传入自定义只读缓存目录时允许无 manifest（便于测试）。
    if (code === 'ENOENT' && input.explicitDirectory !== undefined) {
      return verifyRawReadOnlyCompileCacheDirectory(realCacheDirectory);
    }
    return undefined;
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(rawManifestBytes.toString('utf8'));
  } catch {
    return undefined;
  }
  const manifest = parseCompileCacheManifest(parsedJson);
  if (
    !manifest
    || manifest.platform !== input.platform
    || manifest.architecture !== architecture
    || manifest.runner_file_name !== path.basename(input.runnerPath)
  ) {
    return undefined;
  }

  try {
    const runnerBytes = fs.readFileSync(input.runnerPath);
    if (sha256Hex(runnerBytes) !== manifest.runner_sha256) {
      return undefined;
    }
    const versionDirectory = path.join(realCacheDirectory, manifest.cache_subdirectory);
    const versionStat = fs.statSync(versionDirectory);
    if (!versionStat.isDirectory() || !isPosixReadOnly(versionStat.mode)) {
      return undefined;
    }
    for (const file of manifest.cache_files) {
      const filePath = path.join(realCacheDirectory, file.path);
      const fileStat = fs.statSync(filePath);
      if (!fileStat.isFile() || fileStat.size !== file.size_bytes || !isPosixReadOnly(fileStat.mode)) {
        return undefined;
      }
    }
  } catch {
    return undefined;
  }

  return realCacheDirectory;
}

function verifyRawReadOnlyCompileCacheDirectory(directory: string): string | undefined {
  try {
    const entries = fs.readdirSync(directory, { withFileTypes: true });
    const subdirs = entries.filter(entry => entry.isDirectory());
    if (subdirs.length === 0) return undefined;
    for (const subdir of subdirs) {
      const subdirPath = path.join(directory, subdir.name);
      const subdirStat = fs.statSync(subdirPath);
      if (!isPosixReadOnly(subdirStat.mode)) return undefined;
    }
    return directory;
  } catch {
    return undefined;
  }
}

export function stripCompileCacheEnvironmentKeys(
  environment: Readonly<Record<string, string>>,
): Record<string, string> {
  const sanitized: Record<string, string> = {};
  for (const [key, value] of Object.entries(environment)) {
    const upper = key.toUpperCase();
    if (upper === 'NODE_COMPILE_CACHE' || upper === 'NODE_COMPILE_CACHE_PORTABLE') continue;
    sanitized[key] = value;
  }
  return sanitized;
}

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import {
  COMMAND_RUNNER_COMPILE_CACHE_DIR_NAME,
  COMMAND_RUNNER_COMPILE_CACHE_MANIFEST_FILE_NAME,
  generateCommandRunnerCompileCache,
} from '../generate-command-runner-compile-cache.mjs';

const require = createRequire(import.meta.url);
const {
  assertDirectoryTreeReadOnly,
  lockDirectoryTreeReadOnly,
  unlockDirectoryTreeWritable,
} = require('../command-runner-compile-cache-utils.cjs');
const {
  createAfterPackCommandRunnerCompileCacheHook,
} = require('../after-pack-command-runner-compile-cache.cjs');

const REPOSITORY_ROOT = path.resolve(import.meta.dirname, '..', '..', '..', '..');
const temporaryRoots = [];

function createTempDir(prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  temporaryRoots.push(dir);
  return dir;
}

function resolveAvailableNodeForHost() {
  if (process.platform === 'darwin' && process.arch === 'arm64') {
    const bundled = path.join(
      REPOSITORY_ROOT,
      'extraResources/headless-node-runtime/darwin/arm64/bin/node',
    );
    if (fs.existsSync(bundled)) return bundled;
  }
  if (process.platform === 'win32' && process.arch === 'x64') {
    const bundled = path.join(
      REPOSITORY_ROOT,
      'extraResources/headless-node-runtime/win32/x64/node.exe',
    );
    if (fs.existsSync(bundled)) return bundled;
  }
  return process.execPath;
}

afterEach(() => {
  for (const root of temporaryRoots.splice(0)) {
    unlockDirectoryTreeWritable(root);
    fs.rmSync(root, { recursive: true, force: true });
  }
});

describe('command runner read-only portable compile cache build & packaging', () => {
  it('生成只读 portable:true 缓存，迁移到不同目录后在 chmod 555/444 下仍全命中且零写报错', () => {
    if (process.platform !== 'darwin' && process.platform !== 'win32') return;
    const nodeExecutable = resolveAvailableNodeForHost();
    const buildDir = createTempDir('linnya-cc-build-');
    const relocatedDir = createTempDir('linnya-cc-relocated-');
    const platform = process.platform;
    const runnerFileName = `commandRunnerProcess.${platform}.cjs`;
    const builtRunnerPath = path.join(
      REPOSITORY_ROOT,
      'dist/main/commands',
      runnerFileName,
    );
    const builtDispatcherPath = path.join(
      REPOSITORY_ROOT,
      'dist/main/commands/commandRunnerProcess.cjs',
    );
    expect(fs.existsSync(builtRunnerPath)).toBe(true);
    expect(fs.existsSync(builtDispatcherPath)).toBe(true);

    // 复制已构建 bundle 到独立目录，测试端到端构建期生成 -> 锁定只读 -> 迁址命中。
    fs.copyFileSync(builtRunnerPath, path.join(buildDir, runnerFileName));
    fs.copyFileSync(builtDispatcherPath, path.join(buildDir, 'commandRunnerProcess.cjs'));

    const generated = generateCommandRunnerCompileCache({
      repositoryRoot: REPOSITORY_ROOT,
      commandsOutputDir: buildDir,
      targetPlatform: platform,
      targetArchitecture: process.arch,
      nodeExecutablePath: nodeExecutable,
      log() {},
    });
    expect(generated.status).toBe('generated');
    expect(generated.manifest.portable).toBe(true);
    expect(generated.manifest.runner_file_name).toBe(runnerFileName);
    expect(generated.manifest.cache_files.length).toBeGreaterThanOrEqual(1);
    assertDirectoryTreeReadOnly(generated.cacheDirectory);

    // 把 bundle 和只读缓存整体复制到完全不同的目录（模拟 .app 移动路径），并锁定只读权限。
    fs.cpSync(buildDir, relocatedDir, { recursive: true });
    const relocatedCacheDir = fs.realpathSync(path.join(
      relocatedDir,
      COMMAND_RUNNER_COMPILE_CACHE_DIR_NAME,
      `${platform}-${process.arch}`,
    ));
    lockDirectoryTreeReadOnly(relocatedCacheDir);
    const relocatedRunnerPath = fs.realpathSync(path.join(relocatedDir, runnerFileName));
    const relocatedDispatcherPath = fs.realpathSync(
      path.join(relocatedDir, 'commandRunnerProcess.cjs'),
    );
    assertDirectoryTreeReadOnly(relocatedCacheDir);

    // 1. 直接运行平台 bundle（模拟 createNodeCommandRunnerProcessPort 注入只读环境变量）。
    const directRun = spawnSync(
      nodeExecutable,
      [relocatedRunnerPath, '--compile-cache-warmup'],
      {
        env: {
          PATH: process.env.PATH ?? '',
          ...(process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {}),
          NODE_COMPILE_CACHE: relocatedCacheDir,
          NODE_COMPILE_CACHE_PORTABLE: '1',
          NODE_DEBUG_NATIVE: 'COMPILE_CACHE',
        },
        encoding: 'utf8',
        windowsHide: true,
      },
    );
    expect(directRun.status).toBe(0);
    expect(directRun.stderr).toContain('was accepted');
    expect(directRun.stderr).toContain('skip persisting');
    expect(directRun.stderr).not.toContain('permission denied');

    // 2. 运行兼容分发入口 commandRunnerProcess.cjs（不预置 NODE_COMPILE_CACHE，由分发入口自动挂载只读缓存）。
    const dispatcherRun = spawnSync(
      nodeExecutable,
      [relocatedDispatcherPath, '--compile-cache-warmup'],
      {
        env: {
          PATH: process.env.PATH ?? '',
          ...(process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {}),
          NODE_DEBUG_NATIVE: 'COMPILE_CACHE',
        },
        encoding: 'utf8',
        windowsHide: true,
      },
    );
    expect(dispatcherRun.status).toBe(0);
    expect(dispatcherRun.stderr).toContain('was accepted');
    expect(dispatcherRun.stderr).toContain('skip persisting');
    expect(dispatcherRun.stderr).not.toContain('permission denied');

    // 3. 缓存缺失或被移除时无感回退且退出码仍为 0。
    unlockDirectoryTreeWritable(relocatedCacheDir);
    fs.rmSync(relocatedCacheDir, { recursive: true, force: true });
    const missingCacheRun = spawnSync(
      nodeExecutable,
      [relocatedDispatcherPath, '--compile-cache-warmup'],
      {
        env: {
          PATH: process.env.PATH ?? '',
          ...(process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {}),
        },
        encoding: 'utf8',
        windowsHide: true,
      },
    );
    expect(missingCacheRun.status).toBe(0);
  });

  it('跨平台目标与缺少随包 Node 时优雅跳过；requireBundledNode=true 时明确报错', () => {
    const emptyRepo = createTempDir('linnya-cc-empty-repo-');
    const otherPlatform = process.platform === 'darwin' ? 'win32' : 'darwin';
    const otherArch = otherPlatform === 'win32' ? 'x64' : 'arm64';

    const crossPlatformResult = generateCommandRunnerCompileCache({
      repositoryRoot: emptyRepo,
      commandsOutputDir: emptyRepo,
      targetPlatform: otherPlatform,
      targetArchitecture: otherArch,
      log() {},
    });
    expect(crossPlatformResult).toEqual({
      status: 'skipped',
      reason: 'cross-platform-host',
    });

    if (process.platform === 'darwin' || process.platform === 'win32') {
      const absentNodeResult = generateCommandRunnerCompileCache({
        repositoryRoot: emptyRepo,
        commandsOutputDir: emptyRepo,
        targetPlatform: process.platform,
        targetArchitecture: process.arch,
        requireBundledNode: false,
        log() {},
      });
      expect(absentNodeResult).toEqual({
        status: 'skipped',
        reason: 'bundled-node-absent',
      });

      expect(() => generateCommandRunnerCompileCache({
        repositoryRoot: emptyRepo,
        commandsOutputDir: emptyRepo,
        targetPlatform: process.platform,
        targetArchitecture: process.arch,
        requireBundledNode: true,
        log() {},
      })).toThrow('is not prepared');
    }
  });

  it('afterPack 钩子将解包后的只读编译缓存重新锁定为 0555/0444 并拒绝篡改的 bundle', async () => {
    if (process.platform !== 'darwin' && process.platform !== 'win32') return;
    const nodeExecutable = resolveAvailableNodeForHost();
    const appOutDir = createTempDir('linnya-after-pack-');
    const platform = process.platform;
    const architecture = process.arch;
    const commandsDir = platform === 'darwin'
      ? path.join(appOutDir, 'Linnya.app/Contents/Resources/app.asar.unpacked/dist/main/commands')
      : path.join(appOutDir, 'resources/app.asar.unpacked/dist/main/commands');
    fs.mkdirSync(commandsDir, { recursive: true });

    const runnerFileName = `commandRunnerProcess.${platform}.cjs`;
    fs.copyFileSync(
      path.join(REPOSITORY_ROOT, 'dist/main/commands', runnerFileName),
      path.join(commandsDir, runnerFileName),
    );
    const generated = generateCommandRunnerCompileCache({
      repositoryRoot: REPOSITORY_ROOT,
      commandsOutputDir: commandsDir,
      targetPlatform: platform,
      targetArchitecture: architecture,
      nodeExecutablePath: nodeExecutable,
      log() {},
    });
    expect(generated.status).toBe('generated');

    // 模拟 @electron/asar 解包后目录变成可写 0755/0644。
    unlockDirectoryTreeWritable(generated.cacheDirectory);
    if (process.platform !== 'win32') {
      expect(fs.statSync(generated.cacheDirectory).mode & 0o222).not.toBe(0);
    }

    const hook = createAfterPackCommandRunnerCompileCacheHook({
      hostPlatform: platform,
      hostArchitecture: architecture,
      requireCompileCache: true,
    });
    await hook({
      electronPlatformName: platform,
      arch: architecture === 'arm64' ? 3 : 1,
      appOutDir,
      packager: { appInfo: { productFilename: 'Linnya' } },
    });
    assertDirectoryTreeReadOnly(generated.cacheDirectory);
    expect(
      fs.existsSync(path.join(generated.cacheDirectory, COMMAND_RUNNER_COMPILE_CACHE_MANIFEST_FILE_NAME)),
    ).toBe(true);

    // 篡改打包后的 runner bundle 必须被 afterPack 拒绝。
    fs.appendFileSync(path.join(commandsDir, runnerFileName), '\n// tampered\n');
    await expect(hook({
      electronPlatformName: platform,
      arch: architecture === 'arm64' ? 3 : 1,
      appOutDir,
      packager: { appInfo: { productFilename: 'Linnya' } },
    })).rejects.toThrow('SHA-256 mismatch');
  });
});

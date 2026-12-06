import { createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { parseCommandRunnerRequest } from '@app/schemas/commands';
import type { CommandRunnerProcessHandlers } from '../../../../../domains/commands';
import { createCommandLaunchInvocation } from '../../platform-runtime/functions/createCommandRunnerPlatformLaunchSupport';
import { createNodeCommandRunnerProcessPort } from '../createNodeCommandRunnerProcessPort';
import {
  COMMAND_RUNNER_EMIT_READY_ARG,
  isCommandRunnerReadyFrame,
} from '../definitions/commandRunnerReadyFrame';
import {
  COMMAND_RUNNER_COMPILE_CACHE_DIR_NAME,
  COMMAND_RUNNER_COMPILE_CACHE_MANIFEST_FILE_NAME,
} from '../entry/resolveReadOnlyCommandRunnerCompileCache';

const childProcess = vi.hoisted(() => ({ fork: vi.fn() }));

vi.mock('node:child_process', () => ({ fork: childProcess.fork }));

class FakeNodeChild extends EventEmitter {
  readonly stderr = new PassThrough();
  connected = true;

  send(_message: unknown, callback: (error: Error | null) => void): void {
    callback(null);
  }

  disconnect(): void {
    this.connected = false;
  }

  kill(): boolean {
    return true;
  }
}

function createHandlers(): CommandRunnerProcessHandlers {
  return {
    onMessage() {},
    onDiagnostic() {},
    onDisconnect() {},
    onError() {},
    onClose() {},
  };
}

const temporaryDirectories: string[] = [];

function createTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'linnya-runner-port-'));
  temporaryDirectories.push(dir);
  return dir;
}

function unlockRecursive(targetPath: string): void {
  if (!fs.existsSync(targetPath)) return;
  const stat = fs.lstatSync(targetPath);
  if (stat.isDirectory()) {
    if (process.platform !== 'win32') fs.chmodSync(targetPath, 0o755);
    for (const entry of fs.readdirSync(targetPath)) {
      unlockRecursive(path.join(targetPath, entry));
    }
  } else if (stat.isFile()) {
    fs.chmodSync(targetPath, 0o644);
  }
}

function createCompileCacheFixture(input: {
  readonly commandsDir: string;
  readonly platform: 'darwin' | 'win32';
  readonly architecture?: string;
  readonly bundleContent?: string;
  readonly lockReadOnly?: boolean;
}): {
  readonly genericRunnerPath: string;
  readonly platformRunnerPath: string;
  readonly cacheDir: string;
} {
  const architecture = input.architecture ?? process.arch;
  const genericRunnerPath = path.join(input.commandsDir, 'commandRunnerProcess.cjs');
  const platformRunnerFileName = `commandRunnerProcess.${input.platform}.cjs`;
  const platformRunnerPath = path.join(input.commandsDir, platformRunnerFileName);
  const bundleBytes = Buffer.from(input.bundleContent ?? 'module.exports = {};\n', 'utf8');
  fs.writeFileSync(genericRunnerPath, '/* dispatcher */\n');
  fs.writeFileSync(platformRunnerPath, bundleBytes);

  const cacheDir = path.join(
    input.commandsDir,
    COMMAND_RUNNER_COMPILE_CACHE_DIR_NAME,
    `${input.platform}-${architecture}`,
  );
  const versionSubdirName = `v24.18.1-${architecture}-test`;
  const versionSubdir = path.join(cacheDir, versionSubdirName);
  fs.mkdirSync(versionSubdir, { recursive: true });
  const cacheFileBytes = Buffer.from('fake-v8-code-cache-bytes', 'utf8');
  const cacheFileRelPath = `${versionSubdirName}/deadbeef`;
  const cacheFilePath = path.join(cacheDir, cacheFileRelPath);
  fs.writeFileSync(cacheFilePath, cacheFileBytes);

  const manifest = {
    schema_version: 1,
    node_version: '24.18.1',
    platform: input.platform,
    architecture,
    runner_file_name: platformRunnerFileName,
    runner_sha256: createHash('sha256').update(bundleBytes).digest('hex'),
    portable: true,
    cache_subdirectory: versionSubdirName,
    cache_files: [{
      path: cacheFileRelPath,
      size_bytes: cacheFileBytes.byteLength,
      sha256: createHash('sha256').update(cacheFileBytes).digest('hex'),
    }],
  };
  const manifestPath = path.join(cacheDir, COMMAND_RUNNER_COMPILE_CACHE_MANIFEST_FILE_NAME);
  fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);

  if (input.lockReadOnly !== false && process.platform !== 'win32') {
    fs.chmodSync(cacheFilePath, 0o444);
    fs.chmodSync(manifestPath, 0o444);
    fs.chmodSync(versionSubdir, 0o555);
    fs.chmodSync(cacheDir, 0o555);
  }

  return { genericRunnerPath, platformRunnerPath, cacheDir };
}

describe('Node command runner process factory', () => {
  beforeEach(() => {
    childProcess.fork.mockReset();
  });

  afterEach(() => {
    for (const dir of temporaryDirectories.splice(0)) {
      unlockRecursive(dir);
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('冻结 runtime 与 helper 环境，且不继承宿主 execArgv', () => {
    childProcess.fork.mockReturnValue(new FakeNodeChild());
    const helperEnvironment = { PATH: '/trusted/helper/path' };
    const platformRuntime = {
      schema_version: 1 as const,
      platform: 'win32' as const,
      manifest_path: 'C:\\runtime\\command-runtime.manifest.json',
      expected_runtime_version: '0.1.0',
      expected_application_version: '0.0.38',
      trust: { kind: 'development' as const },
    };
    const port = createNodeCommandRunnerProcessPort({
      runnerPath: '/runtime/commandRunnerProcess.cjs',
      nodeExecutablePath: '/runtime/node',
      helperEnvironment,
      platformRuntime,
    });

    helperEnvironment.PATH = '/mutated/path';
    platformRuntime.manifest_path = 'C:\\mutated\\manifest.json';
    port.fork(createHandlers());

    expect(childProcess.fork).toHaveBeenCalledTimes(1);
    const [runnerPath, argv, options] = childProcess.fork.mock.calls[0] ?? [];
    expect(runnerPath).toBe('/runtime/commandRunnerProcess.cjs');
    expect(argv).toHaveLength(1);
    expect(JSON.parse(String(argv?.[0]))).toEqual({
      schema_version: 1,
      platform: 'win32',
      manifest_path: 'C:\\runtime\\command-runtime.manifest.json',
      expected_runtime_version: '0.1.0',
      expected_application_version: '0.0.38',
      trust: { kind: 'development' },
    });
    expect(options).toMatchObject({
      execPath: '/runtime/node',
      execArgv: [],
      env: { PATH: '/trusted/helper/path' },
      serialization: 'advanced',
      windowsHide: true,
      stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
    });
  });

  it('仅在 emitReady=true 时向 fork argv 追加内部 ready 开关', () => {
    childProcess.fork.mockReturnValue(new FakeNodeChild());
    const port = createNodeCommandRunnerProcessPort({
      runnerPath: '/runtime/commandRunnerProcess.cjs',
      nodeExecutablePath: '/runtime/node',
      helperEnvironment: { PATH: '/usr/bin:/bin' },
      platformRuntime: { schema_version: 1, platform: 'darwin' },
    });

    port.fork(createHandlers(), { emitReady: true });
    const [, readyArgv] = childProcess.fork.mock.calls[0] ?? [];
    expect(readyArgv).toHaveLength(2);
    expect(readyArgv?.[1]).toBe(COMMAND_RUNNER_EMIT_READY_ARG);

    port.fork(createHandlers(), { emitReady: false });
    const [, normalArgv] = childProcess.fork.mock.calls[1] ?? [];
    expect(normalArgv).toHaveLength(1);
  });

  it('自动选择平台专用 runner bundle 与只读 portable 编译缓存，并剥离外部传入的 NODE_COMPILE_CACHE', () => {
    if (process.platform !== 'darwin' && process.platform !== 'win32') return;
    childProcess.fork.mockReturnValue(new FakeNodeChild());
    const commandsDir = createTempDir();
    const fixture = createCompileCacheFixture({
      commandsDir,
      platform: process.platform,
      lockReadOnly: true,
    });
    const platformRuntime = process.platform === 'darwin'
      ? { schema_version: 1 as const, platform: 'darwin' as const }
      : {
          schema_version: 1 as const,
          platform: 'win32' as const,
          manifest_path: 'C:\\runtime\\command-runtime.manifest.json',
          expected_runtime_version: '0.1.0',
          expected_application_version: '0.0.38',
          trust: { kind: 'development' as const },
        };
    const port = createNodeCommandRunnerProcessPort({
      runnerPath: fixture.genericRunnerPath,
      nodeExecutablePath: '/runtime/node',
      helperEnvironment: {
        PATH: '/usr/bin:/bin',
        NODE_COMPILE_CACHE: '/tmp/untrusted-writable-cache',
        NODE_COMPILE_CACHE_PORTABLE: '0',
      },
      platformRuntime,
    });

    port.fork(createHandlers());

    const [resolvedRunnerPath, , options] = childProcess.fork.mock.calls[0] ?? [];
    expect(resolvedRunnerPath).toBe(fs.realpathSync(fixture.platformRunnerPath));
    expect(options?.env).toEqual({
      PATH: '/usr/bin:/bin',
      NODE_COMPILE_CACHE: fs.realpathSync(fixture.cacheDir),
      NODE_COMPILE_CACHE_PORTABLE: '1',
    });
  });

  it('拒绝可写编译缓存目录与 bundle hash 漂移的过期缓存，安全回退为不启用缓存', () => {
    if (process.platform !== 'darwin') return;
    childProcess.fork.mockReturnValue(new FakeNodeChild());

    // 1. 可写目录必须被拒绝，且外部传入的 NODE_COMPILE_CACHE 也被清除。
    const writableCommandsDir = createTempDir();
    const writableFixture = createCompileCacheFixture({
      commandsDir: writableCommandsDir,
      platform: 'darwin',
      lockReadOnly: false,
    });
    const writablePort = createNodeCommandRunnerProcessPort({
      runnerPath: writableFixture.genericRunnerPath,
      nodeExecutablePath: '/runtime/node',
      helperEnvironment: {
        PATH: '/usr/bin:/bin',
        NODE_COMPILE_CACHE: '/tmp/poison-attempt',
      },
      platformRuntime: { schema_version: 1, platform: 'darwin' },
    });
    writablePort.fork(createHandlers());
    expect(childProcess.fork.mock.calls[0]?.[2]?.env).toEqual({
      PATH: '/usr/bin:/bin',
    });

    // 2. runner bundle 升级变更后 SHA-256 不匹配，自动失效并无感回退。
    const staleCommandsDir = createTempDir();
    const staleFixture = createCompileCacheFixture({
      commandsDir: staleCommandsDir,
      platform: 'darwin',
      lockReadOnly: true,
    });
    fs.writeFileSync(staleFixture.platformRunnerPath, 'module.exports = { v: 2 };\n');
    const stalePort = createNodeCommandRunnerProcessPort({
      runnerPath: staleFixture.genericRunnerPath,
      nodeExecutablePath: '/runtime/node',
      helperEnvironment: { PATH: '/usr/bin:/bin' },
      platformRuntime: { schema_version: 1, platform: 'darwin' },
    });
    stalePort.fork(createHandlers());
    expect(childProcess.fork.mock.calls[1]?.[2]?.env).toEqual({
      PATH: '/usr/bin:/bin',
    });
  });

  it('用户命令 launch.environment 不继承 runner 进程的 NODE_COMPILE_CACHE 变量', () => {
    const previousCache = process.env.NODE_COMPILE_CACHE;
    const previousPortable = process.env.NODE_COMPILE_CACHE_PORTABLE;
    process.env.NODE_COMPILE_CACHE = '/app/readonly-compile-cache';
    process.env.NODE_COMPILE_CACHE_PORTABLE = '1';
    try {
      const startRequest = parseCommandRunnerRequest({
        protocol_version: 1,
        kind: 'command_runner_start',
        launch: {
          protocol_version: 1,
          kind: 'pipe_command_launch_snapshot',
          mode: 'pipe',
          stdin: 'closed',
          conversation_root: '/workspace/conversation',
          proposal: {
            protocol_version: 1,
            kind: 'shell_command_proposal',
            identity: {
              conversation_id: 'conv-1',
              agent_run_id: 'run-1',
              origin_tool_call_id: 'tool-1',
              command_execution_id: 'command_execution_00000000-0000-4000-8000-000000000001',
              owner_generation_id: 'command_owner_00000000-0000-4000-8000-000000000001',
              created_at_ms: 1,
            },
            command: 'echo hello',
            cwd: '/workspace/conversation',
            permission: {
              protocol_version: 1,
              kind: 'command_permission_snapshot',
              identity: {
                conversation_id: 'conv-1',
                agent_run_id: 'run-1',
                origin_tool_call_id: 'tool-1',
                command_execution_id: 'command_execution_00000000-0000-4000-8000-000000000001',
                owner_generation_id: 'command_owner_00000000-0000-4000-8000-000000000001',
                created_at_ms: 1,
              },
              base_level: 'standard',
              effective_level: 'standard',
              grant_source: 'global_setting',
              internal_data_access: 'denied',
            },
          },
          permission: {
            protocol_version: 1,
            kind: 'command_permission_snapshot',
            identity: {
              conversation_id: 'conv-1',
              agent_run_id: 'run-1',
              origin_tool_call_id: 'tool-1',
              command_execution_id: 'command_execution_00000000-0000-4000-8000-000000000001',
              owner_generation_id: 'command_owner_00000000-0000-4000-8000-000000000001',
              created_at_ms: 1,
            },
            base_level: 'standard',
            effective_level: 'standard',
            grant_source: 'global_setting',
            internal_data_access: 'denied',
          },
          shell: {
            platform: 'macos',
            shell_semantics_id: 'zsh',
            shell_version: '5.9',
            snapshot_revision: 'rev-1',
            output_text_encoding: 'utf-8',
            command_invocation_profile_id: 'plain-v1',
            executable_path: '/bin/zsh',
            argv_prefix: ['-f', '-c'],
          },
          environment: {
            revision: 'rev-1',
            entries: { PATH: '/usr/bin:/bin' },
          },
          lifecycle_policy: 'terminate_with_run',
          hard_timeout_ms: 10_000,
        },
      });
      if (startRequest.kind !== 'command_runner_start') {
        throw new Error('expected command_runner_start');
      }
      const invocation = createCommandLaunchInvocation(startRequest.launch);
      const envEntries: Readonly<Record<string, string | undefined>> = invocation.environment;
      expect(envEntries.NODE_COMPILE_CACHE).toBeUndefined();
      expect(envEntries.NODE_COMPILE_CACHE_PORTABLE).toBeUndefined();
      expect(envEntries.PATH).toBe('/usr/bin:/bin');
    } finally {
      if (previousCache === undefined) delete process.env.NODE_COMPILE_CACHE;
      else process.env.NODE_COMPILE_CACHE = previousCache;
      if (previousPortable === undefined) delete process.env.NODE_COMPILE_CACHE_PORTABLE;
      else process.env.NODE_COMPILE_CACHE_PORTABLE = previousPortable;
    }
  });

  it('在 fork 前拒绝相对 helper 路径、相对编译缓存目录和 Windows manifest', () => {
    expect(() => createNodeCommandRunnerProcessPort({
      runnerPath: 'relative-runner.cjs',
      nodeExecutablePath: '/runtime/node',
      helperEnvironment: {},
      platformRuntime: { schema_version: 1, platform: 'darwin' },
    })).toThrow('must be absolute');
    expect(() => createNodeCommandRunnerProcessPort({
      runnerPath: '/runtime/runner.cjs',
      nodeExecutablePath: 'relative-node',
      helperEnvironment: {},
      platformRuntime: { schema_version: 1, platform: 'darwin' },
    })).toThrow('must be absolute');
    expect(() => createNodeCommandRunnerProcessPort({
      runnerPath: '/runtime/runner.cjs',
      nodeExecutablePath: '/runtime/node',
      compileCacheDirectory: 'relative-cache',
      helperEnvironment: {},
      platformRuntime: { schema_version: 1, platform: 'darwin' },
    })).toThrow('must be absolute');
    expect(() => createNodeCommandRunnerProcessPort({
      runnerPath: '/runtime/runner.cjs',
      nodeExecutablePath: '/runtime/node',
      helperEnvironment: {},
      platformRuntime: {
        schema_version: 1,
        platform: 'win32',
        manifest_path: 'relative-manifest.json',
        expected_runtime_version: '0.1.0',
        expected_application_version: '0.0.38',
        trust: { kind: 'development' },
      },
    })).toThrow('Windows local process runtime manifest path must be absolute');
    expect(childProcess.fork).not.toHaveBeenCalled();
  });

  it('在 disconnect + exit + stderr.close 均已完成但原生 close 缺失时补发且仅补发一次 onClose', async () => {
    const fakeChild = new FakeNodeChild();
    childProcess.fork.mockReturnValue(fakeChild);
    const onDisconnect = vi.fn();
    const onClose = vi.fn();
    const port = createNodeCommandRunnerProcessPort({
      runnerPath: '/runtime/commandRunnerProcess.cjs',
      nodeExecutablePath: '/runtime/node',
      helperEnvironment: { PATH: '/usr/bin:/bin' },
      platformRuntime: { schema_version: 1, platform: 'darwin' },
    });

    port.fork({
      ...createHandlers(),
      onDisconnect,
      onClose,
    });

    fakeChild.connected = false;
    fakeChild.emit('disconnect');
    fakeChild.emit('exit', 0, null);
    expect(onClose).not.toHaveBeenCalled();

    fakeChild.stderr.emit('close');
    await new Promise<void>(resolve => setImmediate(resolve));
    expect(onDisconnect).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);

    // 若原生 close 随后迟到，绝不重复触发 onClose。
    fakeChild.emit('close', 0, null);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('真实子进程在 command_runner_ready 后由父进程主动 disconnect 时迅速触发 onClose 且无需 kill', async () => {
    if (process.platform !== 'darwin') return;
    const builtRunnerPath = path.resolve('dist/main/commands/commandRunnerProcess.cjs');
    if (!fs.existsSync(builtRunnerPath)) return;

    const bundledNodePath = path.resolve(
      'extraResources/headless-node-runtime/darwin/arm64/bin/node',
    );
    const nodeExecutablePath = fs.existsSync(bundledNodePath)
      ? bundledNodePath
      : process.execPath;

    const actualChildProcess = await vi.importActual<typeof import('node:child_process')>(
      'node:child_process',
    );
    childProcess.fork.mockImplementation(actualChildProcess.fork);

    const port = createNodeCommandRunnerProcessPort({
      runnerPath: builtRunnerPath,
      nodeExecutablePath,
      helperEnvironment: { PATH: '/usr/bin:/bin:/usr/sbin:/sbin' },
      platformRuntime: { schema_version: 1, platform: 'darwin' },
    });

    let resolveReady: (() => void) | undefined;
    const readyPromise = new Promise<void>((resolve) => {
      resolveReady = resolve;
    });
    let resolveClose: (() => void) | undefined;
    const closePromise = new Promise<void>((resolve) => {
      resolveClose = resolve;
    });
    const errors: unknown[] = [];
    let disconnectCount = 0;
    let closeCount = 0;

    const control = port.fork({
      onMessage(message) {
        if (isCommandRunnerReadyFrame(message)) {
          resolveReady?.();
        }
      },
      onDiagnostic() {},
      onDisconnect() {
        disconnectCount += 1;
      },
      onError(error) {
        errors.push(error);
      },
      onClose() {
        closeCount += 1;
        resolveClose?.();
      },
    }, { emitReady: true });

    try {
      await Promise.race([
        readyPromise,
        new Promise<never>((_, reject) => {
          setTimeout(() => reject(new Error('timed out waiting for command_runner_ready')), 5_000);
        }),
      ]);

      const disconnectStartMs = performance.now();
      control.disconnect();

      await Promise.race([
        closePromise,
        new Promise<never>((_, reject) => {
          setTimeout(() => reject(new Error('timed out waiting for onClose after disconnect()')), 1_000);
        }),
      ]);
      const closeElapsedMs = performance.now() - disconnectStartMs;

      // 再等一个微周期确认不会重复派发 onClose。
      await new Promise<void>(resolve => setTimeout(resolve, 30));
      expect(errors).toEqual([]);
      expect(disconnectCount).toBe(1);
      expect(closeCount).toBe(1);
      expect(closeElapsedMs).toBeLessThan(1_000);
    } finally {
      if (closeCount === 0) control.kill();
    }
  });
});

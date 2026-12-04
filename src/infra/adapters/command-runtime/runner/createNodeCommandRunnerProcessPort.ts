import { fork, type ForkOptions } from 'node:child_process';
import path from 'node:path';

import type { CommandRunnerRequestV1 } from '@app/schemas/commands';
import type {
  CommandRunnerProcessForkOptions,
  CommandRunnerProcessHandlers,
  CommandRunnerProcessPort,
} from '../../../../domains/commands';
import type {
  LocalProcessPlatformRuntime,
} from '../../local-process-runtime/platform-runtime';
import {
  serializeLocalProcessPlatformRuntime,
} from '../../local-process-runtime/platform-runtime';
import { COMMAND_RUNNER_EMIT_READY_ARG } from './definitions/commandRunnerReadyFrame';
import {
  resolvePlatformCommandRunnerBundlePath,
  resolveReadOnlyCommandRunnerCompileCacheDirectory,
  stripCompileCacheEnvironmentKeys,
} from './entry/resolveReadOnlyCommandRunnerCompileCache';

export function createNodeCommandRunnerProcessPort(input: {
  readonly runnerPath: string;
  readonly nodeExecutablePath: string;
  readonly helperEnvironment: Readonly<Record<string, string>>;
  readonly platformRuntime: LocalProcessPlatformRuntime;
  readonly compileCacheDirectory?: string;
}): CommandRunnerProcessPort {
  if (!path.isAbsolute(input.runnerPath)) {
    throw new Error('command runner path must be absolute');
  }
  if (!path.isAbsolute(input.nodeExecutablePath)) {
    throw new Error('command runner Node executable path must be absolute');
  }
  if (
    input.compileCacheDirectory !== undefined
    && !path.isAbsolute(input.compileCacheDirectory)
  ) {
    throw new Error('command runner compile cache directory must be absolute');
  }
  const serializedPlatformRuntime = serializeLocalProcessPlatformRuntime(
    input.platformRuntime,
  );
  const resolvedRunnerPath = resolvePlatformCommandRunnerBundlePath({
    runnerPath: input.runnerPath,
    platform: input.platformRuntime.platform,
  });
  const nodeExecutablePath = input.nodeExecutablePath;
  const helperEnvironment = Object.freeze(
    stripCompileCacheEnvironmentKeys(input.helperEnvironment),
  );
  // 仅当随包构建期生成的只读 `portable: true` 编译缓存目录通过只读与 SHA-256 校验时才传入；
  // 缺失、可写或版本不匹配时静默跳过，绝不回退到共享 `/tmp` 或 `$TMPDIR`。
  const readOnlyCompileCacheDirectory = resolveReadOnlyCommandRunnerCompileCacheDirectory({
    runnerPath: resolvedRunnerPath,
    platform: input.platformRuntime.platform,
    explicitDirectory: input.compileCacheDirectory,
  });

  return Object.freeze({
    fork(
      handlers: CommandRunnerProcessHandlers,
      forkOptions?: CommandRunnerProcessForkOptions,
    ) {
      const childEnvironment: Record<string, string> = readOnlyCompileCacheDirectory
        ? {
            ...helperEnvironment,
            NODE_COMPILE_CACHE: readOnlyCompileCacheDirectory,
            NODE_COMPILE_CACHE_PORTABLE: '1',
          }
        : { ...helperEnvironment };
      const argv = forkOptions?.emitReady === true
        ? [serializedPlatformRuntime, COMMAND_RUNNER_EMIT_READY_ARG]
        : [serializedPlatformRuntime];
      const options = {
        execPath: nodeExecutablePath,
        // Electron/开发宿主可能带 inspect、loader 或 preload；内部 helper 必须从干净 Node 启动。
        execArgv: [],
        env: childEnvironment,
        serialization: 'advanced',
        windowsHide: true,
        stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
      } satisfies ForkOptions & { readonly windowsHide: boolean };
      const child = fork(resolvedRunnerPath, argv, options);
      let closed = false;
      let exited = false;
      let disconnected = !child.connected;
      let stderrClosed = !child.stderr;
      let syntheticCloseScheduled = false;

      function emitCloseOnce(): void {
        if (closed) return;
        closed = true;
        handlers.onClose();
      }

      function maybeScheduleSyntheticClose(): void {
        if (closed || syntheticCloseScheduled) return;
        if (!exited || !stderrClosed || (!disconnected && child.connected)) return;
        syntheticCloseScheduled = true;
        // Node 24.18 在 `serialization: 'advanced'` 且父进程主动 `disconnect()` 时，
        // 即使 `disconnect`、`exit` 与 `stderr.close` 均已触发，`child` 的 `'close'` 仍可能永不触发；
        // 延迟一个 `setImmediate` 让原生 `'close'` 优先，若未到则补发一次终态 `onClose()`。
        setImmediate(emitCloseOnce);
      }

      child.on('message', handlers.onMessage);
      child.stderr?.on('data', (chunk: Buffer) => {
        handlers.onDiagnostic(new Uint8Array(
          chunk.buffer,
          chunk.byteOffset,
          chunk.byteLength,
        ));
      });
      child.stderr?.once('error', handlers.onError);
      child.stderr?.once('close', () => {
        stderrClosed = true;
        maybeScheduleSyntheticClose();
      });
      child.once('disconnect', () => {
        disconnected = true;
        handlers.onDisconnect();
        maybeScheduleSyntheticClose();
      });
      child.once('exit', () => {
        exited = true;
        maybeScheduleSyntheticClose();
      });
      child.once('error', handlers.onError);
      child.once('close', emitCloseOnce);

      return Object.freeze({
        send(request: CommandRunnerRequestV1) {
          return new Promise<void>((resolve, reject) => {
            if (closed || !child.connected) {
              reject(new Error('command runner IPC channel is unavailable'));
              return;
            }
            child.send(request, (error) => {
              if (error) reject(error);
              else resolve();
            });
          });
        },
        disconnect() {
          if (!closed && child.connected) child.disconnect();
        },
        kill() {
          if (!closed) child.kill('SIGKILL');
        },
      });
    },
  });
}

import {
  CommandRunnerOwnedPipeProcessLaunchError,
  type LaunchCommandRunnerOwnedPipeProcess,
} from '../../runner/definitions/commandRunnerOwnedPipeProcess';
import {
  CommandRunnerOwnedPtyProcessLaunchError,
  type LaunchCommandRunnerOwnedPtyProcess,
} from '../../runner/definitions/commandRunnerOwnedPtyProcess';
import {
  createMacOsSandboxedOwnedPipeCommandProcess,
  MacOsOwnedPipeCommandProcessLaunchError,
} from '../../macos/createMacOsSandboxedOwnedPipeCommandProcess';
import type {
  LocalProcessPlatformRuntime,
} from '../../../local-process-runtime/platform-runtime';
import {
  createCommandLaunchInvocation,
  createPipePlatformLaunchError,
  createPtyPlatformLaunchError,
  type CommandRunnerPlatformLaunchers,
} from '../functions/createCommandRunnerPlatformLaunchSupport';

/**
 * macOS 一次性命令 runner 的独立平台 launcher 组合根。
 * 不静态引用任何 Windows 实现；PTY 路径保持按需动态加载，普通 pipe 命令不触发 node-pty 加载。
 */
export function createMacOsCommandRunnerPlatformLauncher(
  runtime: LocalProcessPlatformRuntime,
): CommandRunnerPlatformLaunchers {
  if (runtime.platform !== 'darwin') {
    throw new CommandRunnerOwnedPipeProcessLaunchError(
      'runtime_unavailable',
      'macOS command runner received a non-macOS platform runtime',
      { status: 'guaranteed_not_started' },
    );
  }
  if (process.platform !== 'darwin') {
    throw new CommandRunnerOwnedPipeProcessLaunchError(
      'runtime_unavailable',
      'macOS command runtime was configured on another platform',
      { status: 'guaranteed_not_started' },
    );
  }

  const launchOwnedPipeProcess: LaunchCommandRunnerOwnedPipeProcess = async (
    launch,
    options,
  ) => {
    if (launch.shell.platform !== 'macos') {
      throw new CommandRunnerOwnedPipeProcessLaunchError(
        'runtime_unavailable',
        'macOS command runtime received a non-macOS Shell snapshot',
        { status: 'guaranteed_not_started' },
      );
    }
    try {
      return await createMacOsSandboxedOwnedPipeCommandProcess({
        ...createCommandLaunchInvocation(launch, options?.internalEnvironment),
        permissionLevel: launch.permission.effective_level,
        conversationRoot: launch.conversation_root,
        localFolder: launch.local_folder,
      }, options);
    } catch (error) {
      throw createPipePlatformLaunchError({
        failureCode: error instanceof MacOsOwnedPipeCommandProcessLaunchError
          && error.stage === 'sandbox'
          ? 'sandbox_unavailable'
          : 'process_owner_unavailable',
        message: 'macOS command platform owner could not be established',
        error,
      });
    }
  };

  const launchOwnedPtyProcess: LaunchCommandRunnerOwnedPtyProcess = async (
    launch,
    options,
  ) => {
    if (launch.shell.platform !== 'macos') {
      throw new CommandRunnerOwnedPtyProcessLaunchError(
        'runtime_unavailable',
        'macOS command PTY runtime received a non-macOS Shell snapshot',
        { status: 'guaranteed_not_started' },
      );
    }
    // node-pty 只允许显式 PTY run 加载。普通 pipe runner 不能因为共用组合根，
    // 就提前持有 native PTY/helper，避免普通命令冷启动被 PTY 依赖拖累。
    let ptyRuntime: typeof import(
      '../../macos/createMacOsSandboxedOwnedPtyCommandProcess'
    );
    try {
      ptyRuntime = await import(
        '../../macos/createMacOsSandboxedOwnedPtyCommandProcess'
      );
    } catch (error) {
      throw new CommandRunnerOwnedPtyProcessLaunchError(
        'runtime_unavailable',
        'macOS command PTY runtime is unavailable',
        { status: 'guaranteed_not_started' },
        { cause: error },
      );
    }
    try {
      return await ptyRuntime.createMacOsSandboxedOwnedPtyCommandProcess({
        ...createCommandLaunchInvocation(launch, options?.internalEnvironment),
        permissionLevel: launch.permission.effective_level,
        conversationRoot: launch.conversation_root,
        localFolder: launch.local_folder,
        terminalSize: launch.terminal_size,
      }, options);
    } catch (error) {
      throw createPtyPlatformLaunchError({
        failureCode: error instanceof ptyRuntime.MacOsOwnedPtyCommandProcessLaunchError
          && error.stage === 'sandbox'
          ? 'sandbox_unavailable'
          : 'process_owner_unavailable',
        message: 'macOS command PTY platform owner could not be established',
        error,
      });
    }
  };

  return Object.freeze({ launchOwnedPipeProcess, launchOwnedPtyProcess });
}

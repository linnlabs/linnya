import {
  CommandRunnerOwnedPipeProcessLaunchError,
  type LaunchCommandRunnerOwnedPipeProcess,
} from '../../runner/definitions/commandRunnerOwnedPipeProcess';
import type { LaunchCommandRunnerOwnedPtyProcess } from '../../runner/definitions/commandRunnerOwnedPtyProcess';
import type {
  LocalProcessPlatformRuntime,
} from '../../../local-process-runtime/platform-runtime';
import type {
  CommandRunnerPlatformLaunchers,
} from '../functions/createCommandRunnerPlatformLaunchSupport';

export type { CommandRunnerPlatformLaunchers };

/**
 * 兼容跨平台单文件 runner 入口的平台组合路由。
 * 不在模块顶层静态交叉导入 macOS 与 Windows 实现，按当前已冻结平台按需加载对应 launcher；
 * 生产 Node runner 入口请直接使用平台专用入口（macOS / Windows 独立 bundle）。
 */
export function createCommandRunnerPlatformLauncher(
  runtime: LocalProcessPlatformRuntime,
): CommandRunnerPlatformLaunchers {
  if (runtime.platform === 'darwin') {
    if (process.platform !== 'darwin') {
      throw new CommandRunnerOwnedPipeProcessLaunchError(
        'runtime_unavailable',
        'macOS command runtime was configured on another platform',
        { status: 'guaranteed_not_started' },
      );
    }
    let macOsLauncherPromise: Promise<CommandRunnerPlatformLaunchers> | undefined;
    const loadMacOsLauncher = (): Promise<CommandRunnerPlatformLaunchers> => {
      macOsLauncherPromise ??= import('./createMacOsCommandRunnerPlatformLauncher').then(
        module => module.createMacOsCommandRunnerPlatformLauncher(runtime),
      );
      return macOsLauncherPromise;
    };
    const launchOwnedPipeProcess: LaunchCommandRunnerOwnedPipeProcess = async (launch, options) => (
      (await loadMacOsLauncher()).launchOwnedPipeProcess(launch, options)
    );
    const launchOwnedPtyProcess: LaunchCommandRunnerOwnedPtyProcess = async (launch, options) => (
      (await loadMacOsLauncher()).launchOwnedPtyProcess(launch, options)
    );
    return Object.freeze({ launchOwnedPipeProcess, launchOwnedPtyProcess });
  }

  if (process.platform !== 'win32') {
    throw new CommandRunnerOwnedPipeProcessLaunchError(
      'runtime_unavailable',
      'Windows command runtime was configured on another platform',
      { status: 'guaranteed_not_started' },
    );
  }
  let windowsLauncherPromise: Promise<CommandRunnerPlatformLaunchers> | undefined;
  const loadWindowsLauncher = (): Promise<CommandRunnerPlatformLaunchers> => {
    windowsLauncherPromise ??= import('./createWindowsCommandRunnerPlatformLauncher').then(
      module => module.createWindowsCommandRunnerPlatformLauncher(runtime),
    );
    return windowsLauncherPromise;
  };
  const launchOwnedPipeProcess: LaunchCommandRunnerOwnedPipeProcess = async (launch, options) => (
    (await loadWindowsLauncher()).launchOwnedPipeProcess(launch, options)
  );
  const launchOwnedPtyProcess: LaunchCommandRunnerOwnedPtyProcess = async (launch, options) => (
    (await loadWindowsLauncher()).launchOwnedPtyProcess(launch, options)
  );
  return Object.freeze({ launchOwnedPipeProcess, launchOwnedPtyProcess });
}

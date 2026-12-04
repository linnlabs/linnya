import {
  CommandRunnerOwnedPipeProcessLaunchError,
  type LaunchCommandRunnerOwnedPipeProcess,
} from '../../runner/definitions/commandRunnerOwnedPipeProcess';
import {
  CommandRunnerOwnedPtyProcessLaunchError,
  type LaunchCommandRunnerOwnedPtyProcess,
} from '../../runner/definitions/commandRunnerOwnedPtyProcess';
import {
  createWindowsJobOwnedPipeProcessLauncher,
} from '../../../local-process-runtime/windows';
import {
  createWindowsOwnedPipeNativeBindingLoader,
  type WindowsOwnedPipeNativeBindingLoaderOptions,
} from '../../../local-process-runtime/windows/functions/loadWindowsOwnedPipeNativeBinding';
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
 * Windows 一次性命令 runner 的独立平台 launcher 组合根。
 * 彻底不引入 macOS SRT、node-forge、socks 或 node-pty；PTY 路径亦在首次 PTY 调用时按需加载。
 */
export function createWindowsCommandRunnerPlatformLauncher(
  runtime: LocalProcessPlatformRuntime,
): CommandRunnerPlatformLaunchers {
  if (runtime.platform !== 'win32') {
    throw new CommandRunnerOwnedPipeProcessLaunchError(
      'runtime_unavailable',
      'Windows command runner received a non-Windows platform runtime',
      { status: 'guaranteed_not_started' },
    );
  }
  if (process.platform !== 'win32') {
    throw new CommandRunnerOwnedPipeProcessLaunchError(
      'runtime_unavailable',
      'Windows command runtime was configured on another platform',
      { status: 'guaranteed_not_started' },
    );
  }

  const loaderOptions: WindowsOwnedPipeNativeBindingLoaderOptions = {
    manifestPath: runtime.manifest_path,
    expectedRuntimeVersion: runtime.expected_runtime_version,
    expectedApplicationVersion: runtime.expected_application_version,
    trust: runtime.trust.kind === 'release'
      ? {
          kind: 'release',
          expectedPublisherIdentity: runtime.trust.expected_publisher_identity,
        }
      : runtime.trust,
  };
  const pipeLoader = createWindowsOwnedPipeNativeBindingLoader(loaderOptions);
  let pipeNativeBinding: Awaited<ReturnType<typeof pipeLoader.load>> | undefined;
  let ptyRuntimePromise: Promise<{
    readonly createLauncher: (
      typeof import('../../windows/createWindowsJobOwnedPtyCommandProcess')
    )['createWindowsJobOwnedPtyCommandProcessLauncher'];
    readonly binding: Awaited<
      ReturnType<
        ReturnType<
          (typeof import('../../windows/functions/loadWindowsOwnedPtyNativeBinding'))[
            'createWindowsOwnedPtyNativeBindingLoader'
          ]
        >['load']
      >
    >;
  }> | undefined;

  const launchOwnedPipeProcess: LaunchCommandRunnerOwnedPipeProcess = async (
    launch,
    options,
  ) => {
    if (launch.shell.platform !== 'windows') {
      throw new CommandRunnerOwnedPipeProcessLaunchError(
        'runtime_unavailable',
        'Windows command runtime received a non-Windows Shell snapshot',
        { status: 'guaranteed_not_started' },
      );
    }
    try {
      pipeNativeBinding ??= await pipeLoader.load();
      const binding = pipeNativeBinding;
      return await createWindowsJobOwnedPipeProcessLauncher(
        input => binding.createWindowsOwnedPipeProcess(input),
      )(createCommandLaunchInvocation(launch, options?.internalEnvironment), options);
    } catch (error) {
      throw createPipePlatformLaunchError({
        failureCode: 'process_owner_unavailable',
        message: 'Windows command process owner could not be established',
        error,
      });
    }
  };

  const launchOwnedPtyProcess: LaunchCommandRunnerOwnedPtyProcess = async (
    launch,
    options,
  ) => {
    if (launch.shell.platform !== 'windows') {
      throw new CommandRunnerOwnedPtyProcessLaunchError(
        'runtime_unavailable',
        'Windows command PTY runtime received a non-Windows Shell snapshot',
        { status: 'guaranteed_not_started' },
      );
    }
    try {
      const invocation = {
        ...createCommandLaunchInvocation(launch, options?.internalEnvironment),
        terminalSize: launch.terminal_size,
      };
      ptyRuntimePromise ??= (async () => {
        const [ptyLauncherModule, ptyBindingModule] = await Promise.all([
          import('../../windows/createWindowsJobOwnedPtyCommandProcess'),
          import('../../windows/functions/loadWindowsOwnedPtyNativeBinding'),
        ]);
        const ptyLoader = ptyBindingModule.createWindowsOwnedPtyNativeBindingLoader(loaderOptions);
        const binding = await ptyLoader.load();
        return {
          createLauncher: ptyLauncherModule.createWindowsJobOwnedPtyCommandProcessLauncher,
          binding,
        };
      })();
      const ptyRuntime = await ptyRuntimePromise;
      return await ptyRuntime.createLauncher(
        (input, columns, rows) => ptyRuntime.binding.createWindowsOwnedPtyProcess(
          input,
          columns,
          rows,
        ),
      )(invocation, options);
    } catch (error) {
      ptyRuntimePromise = undefined;
      throw createPtyPlatformLaunchError({
        failureCode: 'process_owner_unavailable',
        message: 'Windows command PTY process owner could not be established',
        error,
      });
    }
  };

  return Object.freeze({ launchOwnedPipeProcess, launchOwnedPtyProcess });
}

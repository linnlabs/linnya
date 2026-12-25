import {
  CommandRunnerOwnedPipeProcessLaunchError,
  type LaunchCommandRunnerOwnedPipeProcess,
} from '../../runner/definitions/commandRunnerOwnedPipeProcess';
import {
  CommandRunnerOwnedPtyProcessLaunchError,
  type LaunchCommandRunnerOwnedPtyProcess,
} from '../../runner/definitions/commandRunnerOwnedPtyProcess';
import { OwnedPipeProcessStartupCleanupError } from '../../../../../shared/process-runtime';
import { OwnedPtyCommandProcessStartupCleanupError } from '../../runner/definitions/ownedPtyCommandProcess';
import { resolveCommandInvocationArguments } from '../../runner/functions/resolveCommandInvocationArguments';
import { classifyCommandPlatformLaunchFailure } from '../functions/classifyCommandPlatformLaunchFailure';

export interface CommandRunnerPlatformLaunchers {
  readonly launchOwnedPipeProcess: LaunchCommandRunnerOwnedPipeProcess;
  readonly launchOwnedPtyProcess: LaunchCommandRunnerOwnedPtyProcess;
}

export function createPipePlatformLaunchError(input: {
  readonly failureCode: 'sandbox_unavailable' | 'process_owner_unavailable';
  readonly message: string;
  readonly error: unknown;
}): CommandRunnerOwnedPipeProcessLaunchError {
  return new CommandRunnerOwnedPipeProcessLaunchError(
    classifyCommandPlatformLaunchFailure(input.error) ?? input.failureCode,
    input.message,
    input.error instanceof OwnedPipeProcessStartupCleanupError
      ? {
          status: 'startup_cleanup_observed',
          treeCleanup: input.error.treeCleanup,
          resourceRelease: input.error.resourceRelease,
        }
      : { status: 'guaranteed_not_started' },
    { cause: input.error },
  );
}

export function createPtyPlatformLaunchError(input: {
  readonly failureCode: 'sandbox_unavailable' | 'process_owner_unavailable';
  readonly message: string;
  readonly error: unknown;
}): CommandRunnerOwnedPtyProcessLaunchError {
  return new CommandRunnerOwnedPtyProcessLaunchError(
    classifyCommandPlatformLaunchFailure(input.error) ?? input.failureCode,
    input.message,
    input.error instanceof OwnedPtyCommandProcessStartupCleanupError
      ? {
          status: 'startup_cleanup_observed',
          treeCleanup: input.error.treeCleanup,
          resourceRelease: input.error.resourceRelease,
        }
      : { status: 'guaranteed_not_started' },
    { cause: input.error },
  );
}

export function createCommandLaunchInvocation(
  launch: Parameters<LaunchCommandRunnerOwnedPipeProcess>[0]
    | Parameters<LaunchCommandRunnerOwnedPtyProcess>[0],
  internalEnvironment: Readonly<Record<string, string>> = {},
) {
  return {
    executablePath: launch.shell.executable_path,
    argv: [
      ...launch.shell.argv_prefix,
      ...resolveCommandInvocationArguments({
        shell: launch.shell,
        approvedCommand: launch.proposal.command,
      }),
    ],
    cwd: launch.proposal.cwd,
    environment: {
      ...launch.environment.entries,
      ...internalEnvironment,
    },
  };
}

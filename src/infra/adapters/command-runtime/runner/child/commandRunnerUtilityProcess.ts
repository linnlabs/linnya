import {
  parseSerializedLocalProcessPlatformRuntime,
} from '../../../local-process-runtime/platform-runtime';
import { createCommandRunnerPlatformLauncher } from '../../platform-runtime/orchestration/createCommandRunnerPlatformLauncher';
import { startUtilityCommandRunnerProcess } from '../entry/startUtilityCommandRunnerProcess';

const platformLaunchers = createCommandRunnerPlatformLauncher(
  parseSerializedLocalProcessPlatformRuntime(process.argv[3]),
);
startUtilityCommandRunnerProcess(platformLaunchers);

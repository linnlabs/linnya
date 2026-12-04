import {
  parseSerializedLocalProcessPlatformRuntime,
} from '../../../local-process-runtime/platform-runtime';
import {
  createWindowsCommandRunnerPlatformLauncher,
} from '../../platform-runtime/orchestration/createWindowsCommandRunnerPlatformLauncher';
import { startUtilityCommandRunnerProcess } from './startUtilityCommandRunnerProcess';

const platformLaunchers = createWindowsCommandRunnerPlatformLauncher(
  parseSerializedLocalProcessPlatformRuntime(process.argv[3]),
);
startUtilityCommandRunnerProcess(platformLaunchers);

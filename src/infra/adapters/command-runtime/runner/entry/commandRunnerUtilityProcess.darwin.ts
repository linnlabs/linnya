import {
  parseSerializedLocalProcessPlatformRuntime,
} from '../../../local-process-runtime/platform-runtime';
import {
  createMacOsCommandRunnerPlatformLauncher,
} from '../../platform-runtime/orchestration/createMacOsCommandRunnerPlatformLauncher';
import { startUtilityCommandRunnerProcess } from './startUtilityCommandRunnerProcess';

const platformLaunchers = createMacOsCommandRunnerPlatformLauncher(
  parseSerializedLocalProcessPlatformRuntime(process.argv[3]),
);
startUtilityCommandRunnerProcess(platformLaunchers);

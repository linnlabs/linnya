import {
  parseSerializedLocalProcessPlatformRuntime,
} from '../../../local-process-runtime/platform-runtime';
import { createCommandRunnerPlatformLauncher } from '../../platform-runtime/orchestration/createCommandRunnerPlatformLauncher';
import { startNodeCommandRunnerProcess } from '../orchestration/startNodeCommandRunnerProcess';
import { sanitizeCommandRunnerCompileCacheEnvironment } from '../entry/commandRunnerEntryHelpers';

sanitizeCommandRunnerCompileCacheEnvironment();
const platformLaunchers = createCommandRunnerPlatformLauncher(
  parseSerializedLocalProcessPlatformRuntime(process.argv[2]),
);
startNodeCommandRunnerProcess(platformLaunchers);

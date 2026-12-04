import {
  parseSerializedLocalProcessPlatformRuntime,
} from '../../../local-process-runtime/platform-runtime';
import {
  createWindowsCommandRunnerPlatformLauncher,
} from '../../platform-runtime/orchestration/createWindowsCommandRunnerPlatformLauncher';
import { startNodeCommandRunnerProcess } from '../orchestration/startNodeCommandRunnerProcess';
import {
  runCompileCacheWarmupIfRequested,
  sanitizeCommandRunnerCompileCacheEnvironment,
} from './commandRunnerEntryHelpers';

if (!runCompileCacheWarmupIfRequested('win32')) {
  sanitizeCommandRunnerCompileCacheEnvironment();
  const platformLaunchers = createWindowsCommandRunnerPlatformLauncher(
    parseSerializedLocalProcessPlatformRuntime(process.argv[2]),
  );
  startNodeCommandRunnerProcess(platformLaunchers);
}

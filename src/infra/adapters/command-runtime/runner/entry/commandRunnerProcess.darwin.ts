import {
  parseSerializedLocalProcessPlatformRuntime,
} from '../../../local-process-runtime/platform-runtime';
import {
  createMacOsCommandRunnerPlatformLauncher,
} from '../../platform-runtime/orchestration/createMacOsCommandRunnerPlatformLauncher';
import { startNodeCommandRunnerProcess } from '../orchestration/startNodeCommandRunnerProcess';
import {
  runCompileCacheWarmupIfRequested,
  sanitizeCommandRunnerCompileCacheEnvironment,
} from './commandRunnerEntryHelpers';

if (!runCompileCacheWarmupIfRequested('darwin')) {
  sanitizeCommandRunnerCompileCacheEnvironment();
  const platformLaunchers = createMacOsCommandRunnerPlatformLauncher(
    parseSerializedLocalProcessPlatformRuntime(process.argv[2]),
  );
  startNodeCommandRunnerProcess(platformLaunchers);
}

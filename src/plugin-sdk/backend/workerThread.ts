import type {
  PluginWorkerThread,
  PluginWorkerThreadOptions,
} from '@linnya/plugin-host-contract/backend/workerThread';
import { createDiagnosticOutputWorker } from 'src/infra/task-queue/diagnosticOutputWorker';

export type * from '@linnya/plugin-host-contract/backend/workerThread';

/** 插件线程与 Host 自己的 Worker 共用同一个诊断流入口，stdio 规则只有一处 owner。 */
export function createPluginWorkerThread(
  entryPath: string,
  options: PluginWorkerThreadOptions = {},
): PluginWorkerThread {
  return createDiagnosticOutputWorker(entryPath, { name: options.name });
}

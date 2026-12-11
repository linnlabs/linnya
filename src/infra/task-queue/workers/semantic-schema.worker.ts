import { executePluginFieldWork } from 'src/app-hosts/linnya/adapters/semantic-schema-worker/executePluginFieldWork';
import { parentPort, workerData } from 'node:worker_threads';
import { withActionActor } from 'src/domains/action-ledger';
import { manageSemanticSchema } from 'src/app-hosts/linnya/application/semantic-schema/orchestration/manageSemanticSchema';
import { executeSchemaCliWork } from 'src/app-hosts/linnya/application/core-cli/orchestration/executeSchemaCliWork';
import type { SchemaWorkerInput } from 'src/app-hosts/linnya/adapters/semantic-schema-worker/schemaWorker';
import { openInitializedSqliteConnection } from '../../sqlite/connectionOnly';
import { readWorkerHostData } from '../definitions/workerHostData';

if (!parentPort) throw new Error('字段管理需要由 Host 任务线程启动');
const input: SchemaWorkerInput = workerData;
const check = () => {
  if (Atomics.load(input.cancelled, 0)) throw new Error('字段操作已取消');
};
function execute() {
  check();
  const { database } = readWorkerHostData(workerData);
  const db = openInitializedSqliteConnection({
    databasePath: database.path,
    schemaVersion: database.schemaVersion,
  });
  try {
    const { work } = input;
    if (work.entry === 'plugin')
      return withActionActor(input.actor, () =>
        executePluginFieldWork(db, work, input.actor, check, input.publishing)
      );
    const result = withActionActor(input.actor, () =>
      work.entry === 'management'
        ? manageSemanticSchema(db, work.request, check)
        : executeSchemaCliWork(db, work.projectId, work.command, check)
    );
    const changed =
      'ok' in result
        ? result.ok && (result.action === 'undo' || result.action === 'apply')
        : result.exitCode === 0 &&
          work.entry === 'cli' &&
          (work.command.kind === 'undo' || work.command.confirmed);
    if (!changed) check();
    return { result, changed };
  } finally {
    db.close();
  }
}
try {
  parentPort.postMessage({ type: 'completed', result: execute() });
} catch (error) {
  parentPort.postMessage({
    type: 'failed',
    error: error instanceof Error ? error.message : String(error),
  });
}

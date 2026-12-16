import { randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import { z } from 'zod';
import {
  SemanticSchemaManageResultSchema,
  WorkspaceDocumentUpdatedEventSchema,
  type SemanticSchemaManageRequest,
} from '@app/schemas';
import type { ActionActor } from 'src/domains/action-ledger';
import { notifyCommittedRecordDefinition } from 'src/domains/semantic-layer';
import { waitForWorkspaceWrite } from 'src/infra/sqlite/waitForWorkspaceWrite';
import { WorkerThreadQueue, type WorkerJob } from 'src/infra/task-queue/WorkerThreadQueue';
import type {
  SchemaCliExecution,
  SchemaCliWork,
} from '../../application/core-cli/orchestration/executeSchemaCliWork';

export type SchemaWorkerInput = {
  readonly actor: ActionActor;
  readonly publishing: Int32Array<SharedArrayBuffer>;
  readonly cancelled: Int32Array<SharedArrayBuffer>;
  readonly work:
    | {
        entry: 'plugin';
        pluginId: string;
        documentTypes: readonly string[];
        artifactDirectory: string;
        entryPath: string;
        payload: unknown;
      }
    | { entry: 'management'; request: SemanticSchemaManageRequest }
    | { entry: 'cli'; command: SchemaCliWork; projectId: string | null };
};

const reply = z.object({
  changed: z.boolean(),
  result: z.union([
    z.object({
      pluginResult: z.unknown(),
      documents: z.array(
        WorkspaceDocumentUpdatedEventSchema.pick({
          projectId: true,
          documentId: true,
          nodeType: true,
          versionNumber: true,
          mutationKind: true,
        })
      ),
    }),
    SemanticSchemaManageResultSchema,
    z.object({ exitCode: z.number(), stdout: z.string(), stderr: z.string() }),
  ]),
});

const owners = new WeakMap<Database.Database, ReturnType<typeof createSchemaWorker>>();
export function workspaceSchemaWorker(db: Database.Database) {
  const owner = owners.get(db);
  if (!owner) throw new Error('工作区字段管理线程尚未初始化');
  return owner;
}

/** 同一工作区只有一项字段作业占用资源。普通请求继续使用主连接，等待中的作业也可取消。 */
export function createSchemaWorker(db: Database.Database, script: string) {
  const stopping = new AbortController();
  const pending = new Map<
    string,
    {
      publishing: Int32Array<SharedArrayBuffer>;
      resolve(value: z.infer<typeof reply>): void;
      reject(reason: Error): void;
    }
  >();
  let drained: (() => void) | undefined;
  let shutdown: Promise<void> | undefined;
  let queue: WorkerThreadQueue<SchemaWorkerInput> | undefined;
  function startQueue() {
    const jobs = new WorkerThreadQueue<SchemaWorkerInput>({
      maxConcurrency: 1,
      workerScript: script,
      hostData: {
        database: {
          path: db.name,
          schemaVersion: z
            .number()
            .int()
            .parse(db.pragma('user_version', { simple: true })),
        },
      },
    });
    jobs.on('taskCompleted', ({ taskId, result }: { taskId: string; result: unknown }) => {
      const parsed = reply.safeParse(result);
      if (parsed.success) {
        if (parsed.data.changed) notifyCommittedRecordDefinition(db);
        pending.get(taskId)?.resolve(parsed.data);
      } else pending.get(taskId)?.reject(parsed.error);
    });
    jobs.on('taskFailed', (job: WorkerJob<SchemaWorkerInput>) =>
      pending.get(job.id)?.reject(new Error(job.error))
    );
    return jobs;
  }
  async function run(work: SchemaWorkerInput['work'], actor: ActionActor, signal?: AbortSignal) {
    const lifetime = signal ? AbortSignal.any([signal, stopping.signal]) : stopping.signal;
    lifetime.throwIfAborted();
    const id = randomUUID();
    const publishing = new Int32Array(new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT));
    const cancelled = new Int32Array(new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT));
    const abort = () => {
      Atomics.store(cancelled, 0, 1);
    };
    lifetime.addEventListener('abort', abort, { once: true });
    try {
      const jobs = (queue ??= startQueue());
      const response = await new Promise<z.infer<typeof reply>>((resolve, reject) => {
        pending.set(id, { publishing, resolve, reject });
        void jobs.addJob(id, { work, actor, cancelled, publishing }).catch(reject);
      });
      return response.result;
    } catch (error) {
      lifetime.throwIfAborted();
      throw error;
    } finally {
      lifetime.removeEventListener('abort', abort);
      pending.delete(id);
      if (!pending.size) drained?.();
    }
  }
  const cli: SchemaCliExecution['cli'] = async (command, projectId, actor, signal) => {
    const result = await run({ entry: 'cli', command, projectId }, actor, signal);
    if (!('exitCode' in result)) throw new Error('字段命令返回了错误的响应种类');
    return result;
  };
  const owner = {
    cli,
    async plugin(
      work: Extract<SchemaWorkerInput['work'], { entry: 'plugin' }>,
      actor: ActionActor,
      signal: AbortSignal
    ) {
      const result = await run(work, actor, signal);
      if (!('pluginResult' in result)) throw new Error('插件字段作业返回了错误的响应种类');
      return result;
    },
    async manage(request: SemanticSchemaManageRequest, signal?: AbortSignal) {
      const result = await run({ entry: 'management', request }, { kind: 'user' }, signal);
      if (!('ok' in result)) throw new Error('字段管理返回了错误的响应种类');
      return result;
    },
    hasActiveWork: () => pending.size > 0,
    async write<T>(operation: () => T, signal?: AbortSignal) {
      const lifetime = signal ? AbortSignal.any([signal, stopping.signal]) : stopping.signal;
      lifetime.throwIfAborted();
      if (!pending.size) return operation();
      return waitForWorkspaceWrite(db, operation, lifetime, () => {
        for (const job of pending.values()) if (Atomics.load(job.publishing, 0)) return true;
        return false;
      });
    },
    stop() {
      return (shutdown ??= (async () => {
        stopping.abort();
        if (pending.size)
          await new Promise<void>(resolve => {
            drained = resolve;
          });
        await queue?.shutdown();
        owners.delete(db);
      })());
    },
  };
  owners.set(db, owner);
  return owner;
}

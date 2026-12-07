import { randomUUID } from 'node:crypto';
import type {
  GenerationBatch,
  PluginGenerationRequest,
  submitPluginGeneration,
} from '@plugin/backend/pluginGeneration';
import type { SemanticRecordPort } from '@plugin/backend/semanticRecords';
import type { PluginSqliteDatabasePort } from '@plugin/backend/toolRuntime';
import type { GenerationMessage } from '../../../shared/features/generation/messages';
import type {
  BaseGenerationItem,
  BaseGenerationProgress,
  BaseGenerationStart,
} from '../../../shared/definitions/generation';
import { planGeneration } from './selection';
import { writeGenerationItem } from './writeback';

type Entry = {
  db: PluginSqliteDatabasePort;
  containerId: string;
  handle: GenerationBatch;
  skipped: ReadonlyMap<string, BaseGenerationItem>;
};
function status(entry: Entry): BaseGenerationProgress {
  const { state, inFlightCount, items } = entry.handle.progress();
  const submittedIds = new Set(items.map(item => item.id));
  return {
    state,
    inFlightCount,
    items: [
      ...items.map(item => entry.skipped.get(item.id) ?? item),
      ...Array.from(entry.skipped.values()).filter(item => !submittedIds.has(item.id)),
    ],
  };
}
export function generationBatches(submit: typeof submitPluginGeneration) {
  const entries = new Map<string, Entry>();
  return {
    async start(
      db: PluginSqliteDatabasePort,
      project: string,
      port: SemanticRecordPort,
      event: unknown,
      msg: Extract<GenerationMessage, { op: 'submit' }>
    ): Promise<BaseGenerationStart> {
      const plan = planGeneration(db, project, port, msg);
      if (!plan.items.size)
        return { status: 'nothing_to_generate', items: [...plan.skipped.values()] };
      const batchId = randomUUID(),
        settings = plan.config.settings;
      const jobs = Array.from(plan.items, ([id, item]) => ({
        id,
        prompt: item.inputs.prompt,
        referenceAssetIds: item.inputs.referenceAssetIds,
      }));
      const base = { projectId: project, maxConcurrency: 4 };
      const request: PluginGenerationRequest =
        settings.kind === 'text'
          ? { ...base, kind: 'text', items: jobs.map(({ id, prompt }) => ({ id, prompt })) }
          : {
              ...base,
              kind: 'image',
              items: jobs.map(job => ({ ...job, count: settings.count, shape: settings.shape })),
            };
      const result = await submit(event, request, (id, output) =>
        writeGenerationItem(db, project, port, msg, plan, batchId, id, output)
      );
      if (result.status !== 'started') return result;
      entries.set(batchId, {
        db,
        containerId: msg.containerId,
        handle: result.batch,
        skipped: plan.skipped,
      });
      return { status: 'started', batchId };
    },
    async control(
      db: PluginSqliteDatabasePort,
      event: unknown,
      msg: Extract<GenerationMessage, { batchId: string }>
    ) {
      const entry = entries.get(msg.batchId);
      if (!entry || entry.db !== db || entry.containerId !== msg.containerId)
        throw new Error('本表没有这次生成记录。');
      switch (msg.op) {
        case 'progress':
          return status(entry);
        case 'stop':
          entry.handle.stop();
          return null;
        case 'cancelItem':
          entry.handle.cancelItem(msg.rowId);
          return null;
        case 'release': {
          const { state } = entry.handle.progress();
          if (state === 'running' || state === 'stopping')
            throw new Error('请在批次结束后释放进度。');
          await entry.handle.settled();
          entries.delete(msg.batchId);
          return null;
        }
        case 'resume':
        case 'retry': {
          const result =
            msg.op === 'retry'
              ? await entry.handle.retry(event, msg.rowIds)
              : await entry.handle.resume(event);
          return result.status === 'started' ? { status: 'started', batchId: msg.batchId } : result;
        }
      }
    },
    async close() {
      const jobs = [...entries.values()];
      entries.clear();
      for (const job of jobs) job.handle.abort();
      await Promise.all(jobs.map(job => job.handle.settled()));
    },
  };
}

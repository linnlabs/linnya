import { randomUUID } from 'node:crypto';
import type {
  GenerationBatch,
  GenerationStart,
  GenerationWriteback,
  PluginGenerationRequest,
  submitPluginGeneration,
} from '@plugin/backend/pluginGeneration';
import type { SemanticRecordPort } from '@plugin/backend/semanticRecords';
import type { PluginSqliteDatabasePort } from '@plugin/backend/toolRuntime';
import type { GenerationMessage } from '../../../shared/features/generation/messages';
import type {
  BaseGenerationItem,
  BaseRecoverableGenerationBatch,
  BaseGenerationProgress,
  BaseGenerationStart,
} from '../../../shared/definitions/generation';
import { columnContext } from '../baseDocument/columns';
import { baseColumnTypes } from '../columnTypes';
import { generationInstructions } from './instructions';
import { planGeneration } from './selection';
import { writeGenerationItem } from './writeback';

type Entry = Pick<BaseRecoverableGenerationBatch, 'columnId' | 'kind' | 'viewId' | 'scope'> & {
  db: PluginSqliteDatabasePort;
  containerId: string;
  handle: GenerationBatch;
  confirmations: number;
  expiry?: ReturnType<typeof setTimeout>;
  stopRequested: boolean;
  outcomes: ReadonlyMap<string, BaseGenerationItem>;
  previous?: readonly BaseGenerationItem[];
  regenerate(event: unknown, ids: ReadonlySet<string>): Promise<GenerationStart>;
};
function status(entry: Entry, host = entry.handle.progress()): BaseGenerationProgress {
  const { state, inFlightCount } = host;
  const current = new Map(
    host.items.map(item => [
      item.id,
      item.state === 'completed' ? (entry.outcomes.get(item.id) ?? item) : item,
    ])
  );
  if (entry.previous) {
    // 只重新请求指定行，保留同批其他行和原顺序。重试时若尚未派发就停止，仍显示上次失败。
    const merged = entry.previous.map(item => {
      const next = current.get(item.id);
      return !next || next.state === 'not_started' ? item : next;
    });
    // 停止后可以先重试失败格。子批次完成时，原批次里尚未派发的行仍可继续。
    const stillStopped = state === 'finished' && merged.some(item => item.state === 'not_started');
    return { state: stillStopped ? 'stopped' : state, inFlightCount, items: merged };
  }
  for (const [id, item] of entry.outcomes) {
    if (!current.has(id)) current.set(id, item);
  }
  return { state, inFlightCount, items: [...current.values()] };
}

async function restart(
  entry: Entry,
  event: unknown,
  rowIds?: readonly string[]
): Promise<GenerationStart> {
  const host = entry.handle.progress();
  const target = rowIds ? 'failed' : 'not_started';
  const previous = status(entry, host).items;
  const eligible = new Set(previous.filter(item => item.state === target).map(item => item.id));
  const ids = rowIds ? new Set(rowIds) : eligible;
  if (!ids.size || rowIds?.some(id => !eligible.has(id))) return { status: 'invalid_request' };
  const retryable = new Set(host.items.filter(item => item.state === target).map(item => item.id));
  if ([...ids].every(id => retryable.has(id)))
    return rowIds ? entry.handle.retry(event, rowIds) : entry.handle.resume(event);

  // 宿主已成功交付但列校验未通过，原句柄无法重试这种结果。仍由宿主确认、调度原提示词。
  const result = await entry.regenerate(event, ids);
  if (result.status === 'started') {
    entry.previous = previous;
    entry.handle = result.batch;
  }
  return result;
}
function actionsFor(progress: BaseGenerationProgress, stopRequested: boolean) {
  // 手动停止后的继续和重试是两组独立的工作。宿主派完最后一行后，仍须能找回之前的失败项。
  const canRestart =
    progress.state === 'stopped' ||
    (stopRequested &&
      (progress.state === 'finished' ||
        (progress.state === 'consecutive_failures' && progress.inFlightCount === 0)));
  return {
    stop: progress.state === 'running',
    resume: canRestart && progress.items.some(item => item.state === 'not_started'),
    retry: canRestart && progress.items.some(item => item.state === 'failed'),
  };
}
export function generationBatches(
  submit: typeof submitPluginGeneration,
  changed: (table: string) => void
) {
  const entries = new Map<string, Entry>();
  // 原页面仍可读取已结束批次的总结；重开表只扫描还能操作的句柄。
  const discoverable = new Map<string, Entry>();
  function track(batchId: string, entry: Entry) {
    clearTimeout(entry.expiry);
    discoverable.set(batchId, entry);
    void entry.handle.settled().then(() => {
      if (!discoverable.has(batchId)) return;
      const progress = status(entry);
      const actions = actionsFor(progress, entry.stopRequested);
      if (!actions.stop && progress.state !== 'stopping' && !actions.resume && !actions.retry) {
        discoverable.delete(batchId);
        // 用户切走后不会主动 release。已结束的批次只暂存总结，仍能继续或重试的批次留给恢复入口。
        entry.expiry = setTimeout(() => {
          if (!entry.confirmations) entries.delete(batchId);
        }, 10 * 60_000).unref();
      }
      // 连续失败可能中断停止中的批次，不会产生写回通知。结算后要让各页重新读取可用动作。
      if (entry.stopRequested) changed(entry.containerId);
    });
    changed(entry.containerId);
  }
  return {
    listRecoverable(
      db: PluginSqliteDatabasePort,
      containerId: string
    ): BaseRecoverableGenerationBatch[] {
      const result: BaseRecoverableGenerationBatch[] = [];
      for (const [batchId, entry] of discoverable) {
        if (entry.db !== db || entry.containerId !== containerId) continue;
        const progress = status(entry);
        const actions = actionsFor(progress, entry.stopRequested);
        if (actions.stop || progress.state === 'stopping' || actions.resume || actions.retry) {
          const { columnId, kind, viewId, scope } = entry;
          result.push({ batchId, columnId, kind, viewId, scope, progress, actions });
        }
      }
      return result;
    },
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
      const context = columnContext({ records: port }, plan.column);
      const acceptedValue = baseColumnTypes[plan.column.type].acceptedValue(context);
      const jobs = Array.from(plan.items, ([id, item]) => ({
        id,
        prompt: item.inputs.prompt,
        referenceAssetIds: item.inputs.referenceAssetIds,
      }));
      const base = { projectId: project, maxConcurrency: 4 };
      const outcomes = new Map<string, BaseGenerationItem>(plan.skipped);
      const writeback: GenerationWriteback = (id, output) => {
        // 解析失败是单格业务结果。抛出异常会触发宿主连续失败停批，且重试只会重放同一份原文。
        const outcome = writeGenerationItem(db, project, port, msg, plan, batchId, id, output);
        if (outcome) outcomes.set(id, outcome);
        else outcomes.delete(id);
      };
      function generate(gesture: unknown, ids?: ReadonlySet<string>) {
        const selected = ids ? jobs.filter(job => ids.has(job.id)) : jobs;
        const request: PluginGenerationRequest =
          settings.kind === 'text'
            ? {
                ...base,
                kind: 'text',
                instructions: generationInstructions(context, acceptedValue),
                items: selected.map(({ id, prompt }) => ({ id, prompt })),
              }
            : {
                ...base,
                kind: 'image',
                items: selected.map(job => ({
                  ...job,
                  count: settings.count,
                  shape: settings.shape,
                })),
              };
        return submit(gesture, request, writeback);
      }
      const result = await generate(event);
      if (result.status !== 'started') return result;
      const entry: Entry = {
        columnId: msg.columnId,
        kind: settings.kind,
        scope: msg.scope,
        viewId: msg.viewId,
        db,
        containerId: msg.containerId,
        handle: result.batch,
        confirmations: 0,
        stopRequested: false,
        outcomes,
        regenerate: generate,
      };
      entries.set(batchId, entry);
      track(batchId, entry);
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
          if (entry.handle.progress().state === 'stopping') entry.stopRequested = true;
          changed(entry.containerId);
          return null;
        case 'cancelItem':
          entry.handle.cancelItem(msg.rowId);
          changed(entry.containerId);
          return null;
        case 'release': {
          const { state } = entry.handle.progress();
          if (entry.confirmations || state === 'running' || state === 'stopping')
            throw new Error('请在批次结束后释放进度。');
          clearTimeout(entry.expiry);
          entries.delete(msg.batchId);
          discoverable.delete(msg.batchId);
          changed(entry.containerId);
          await entry.handle.settled();
          return null;
        }
        case 'resume':
        case 'retry': {
          const { state, inFlightCount } = entry.handle.progress();
          if (entry.confirmations || state === 'running' || state === 'stopping' || inFlightCount)
            return { status: 'invalid_request' };
          // 宿主确认框打开时进度仍可能是 stopped，另一页关闭横幅不能释放原句柄。
          entry.confirmations++;
          try {
            const result = await restart(entry, event, msg.op === 'retry' ? msg.rowIds : undefined);
            if (result.status !== 'started') return result;
            track(msg.batchId, entry);
            return { status: 'started', batchId: msg.batchId };
          } finally {
            entry.confirmations--;
          }
        }
      }
    },
    async close() {
      const jobs = [...entries.values()];
      entries.clear();
      discoverable.clear();
      for (const job of jobs) {
        clearTimeout(job.expiry);
        job.handle.abort();
      }
      await Promise.all(jobs.map(job => job.handle.settled()));
    },
  };
}

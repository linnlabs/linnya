import type { GenerationBatch, GenerationItemStatus, GenerationProgress, GenerationStart, submitPluginGeneration } from '../../pluginGeneration';
import { PluginGenerationRequestSchema } from '@app/schemas';
import { runGenerationItem } from './runGenerationItem.ts';
import type { GenerationExecution, GenerationJob, GenerationWork } from '../definitions/generationWork.ts';

export interface GenerationSummary {
  readonly projectId: string;
  readonly kind: 'image' | 'text';
  readonly itemCount: number;
  readonly imageCount: number;
}
export interface GenerationScope {
  readonly pluginId: string;
  readonly signal: AbortSignal;
  confirm(summary: GenerationSummary): Promise<{ modelId: string | null } | null>;
}
/** 每个句柄只持有自己的任务和回调；完成后由持有它的插件决定何时释放。 */
export function createGenerationRuntime(takeScope: (event: unknown) => GenerationScope | undefined, execute: GenerationExecution): typeof submitPluginGeneration {
  return async (event, input, writeback) => {
    const owner = takeScope(event);
    if (!owner || owner.signal.aborted) return { status: 'user_interface_required' };
    const ownerPluginId = owner.pluginId;
    // parse 同时复制全部嵌套参数；确认期间插件无法追加项或更换参考图。
    const parsed = PluginGenerationRequestSchema.safeParse(input);
    if (!parsed.success) return { status: 'invalid_request' };
    const request = parsed.data;
    const work: GenerationWork[] = request.kind === 'text'
      ? request.items.map((item): GenerationWork => request.instructions === undefined
          ? { kind: 'text', item }
          : { kind: 'text', item, instructions: request.instructions })
      : request.items.map(item => ({ kind: 'image', item }));
    const jobs = new Map<string, GenerationJob>(work.map(w => [w.item.id, { work: w, status: { id: w.item.id, state: 'not_started' } }]));
    // 排队只属于本轮；重试项尚未派发就被停止时，仍应保留上一次失败及其原因。
    const queued = new Set<GenerationJob>();
    let state: GenerationProgress['state'] = 'finished';
    let completion = Promise.resolve();
    let busy = false;
    function cancel(job: GenerationJob) {
      // 写回已开始就等待其提交，以免把已经保存的结果再生成一次。
      if (job.writing) return;
      if (queued.delete(job)) job.status = { id: job.status.id, state: 'failed', reason: 'cancelled' };
      job.controller?.abort();
    }
    function interrupt(reason: 'stopped' | 'consecutive_failures') {
      if (state !== 'running' && state !== 'stopping') return;
      state = reason;
      jobs.forEach(cancel);
    }
    async function start(scope: GenerationScope, selection: GenerationJob[]): Promise<GenerationStart> {
      busy = true;
      const answer = await scope.confirm({
        projectId: request.projectId,
        kind: request.kind,
        itemCount: selection.length,
        imageCount: selection.reduce((n, job) => n + (job.work.kind === 'image' ? job.work.item.count : 0), 0),
      }).catch(error => {
        busy = false;
        throw error;
      });
      if (!answer || scope.signal.aborted) {
        busy = false;
        return { status: 'cancelled' };
      }
      const modelId = answer.modelId;
      state = 'running';
      selection.forEach(job => queued.add(job));
      const iterator = queued.values();
      let failures = 0;
      async function consume() {
        for (const job of iterator) {
          queued.delete(job);
          const id = job.work.item.id;
          const reason = await runGenerationItem(job, request.projectId, modelId, execute, writeback);
          job.status = reason ? { id, state: 'failed', reason } : { id, state: 'completed' };
          if (!reason) failures = 0;
          else if (reason !== 'cancelled' && ++failures >= 3) interrupt('consecutive_failures');
        }
      }
      const abort = () => interrupt('stopped');
      scope.signal.addEventListener('abort', abort, { once: true });
      completion = Promise.all(Array.from({ length: Math.min(selection.length, request.maxConcurrency) }, consume)).then(() => {
        scope.signal.removeEventListener('abort', abort);
        if (state === 'stopping') state = 'stopped';
        else if (state === 'running') state = neverStarted().length ? 'stopped' : 'finished';
        busy = false;
      });
      return { status: 'started', batch };
    }
    function neverStarted() {
      return Array.from(jobs.values()).filter(job => job.status.state === 'not_started');
    }
    async function restart(event: unknown, select: () => GenerationJob[]): Promise<GenerationStart> {
      const scope = takeScope(event);
      if (!scope || scope.pluginId !== ownerPluginId || scope.signal.aborted) return { status: 'user_interface_required' };
      if (busy) return { status: 'invalid_request' };
      const selection = select();
      return selection.length ? start(scope, selection) : { status: 'invalid_request' };
    }
    const batch: GenerationBatch = {
      progress() {
        const items = Array.from(jobs.values(), (job): GenerationItemStatus =>
          queued.has(job) ? { id: job.work.item.id, state: 'queued' } : { ...job.status });
        return { state, items, inFlightCount: items.filter(item => item.state === 'running').length };
      },
      settled: () => completion,
      stop() {
        if (state !== 'running') return;
        state = 'stopping';
        queued.clear();
      },
      abort: () => interrupt('stopped'),
      cancelItem(id) { const job = jobs.get(id); if (job) cancel(job); },
      resume: event => restart(event, neverStarted),
      retry: (event, ids) => restart(event, () => {
        if (ids.length !== new Set(ids).size) return [];
        const selection: GenerationJob[] = [];
        for (const id of ids) {
          const job = jobs.get(id);
          if (job?.status.state !== 'failed') return [];
          selection.push(job);
        }
        return selection;
      }),
    };
    return start(owner, [...jobs.values()]);
  };
}

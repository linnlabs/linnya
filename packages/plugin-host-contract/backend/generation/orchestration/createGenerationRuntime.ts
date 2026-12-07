import type { GenerationBatch, GenerationProgress, GenerationStart, submitPluginGeneration } from '../../pluginGeneration';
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
    // parse 同时复制全部嵌套参数；确认期间插件无法追加项或更换参考图。
    const parsed = PluginGenerationRequestSchema.safeParse(input);
    if (!parsed.success) return { status: 'invalid_request' };
    const request = parsed.data;
    const work: GenerationWork[] = request.kind === 'text'
      ? request.items.map(item => ({ kind: 'text', item })) : request.items.map(item => ({ kind: 'image', item }));
    const jobs = new Map<string, GenerationJob>(work.map(w => [w.item.id, { work: w, status: { id: w.item.id, state: 'queued' } }]));
    let state: GenerationProgress['state'] = 'finished';
    let completion = Promise.resolve();
    let busy = false;
    function cancel(job: GenerationJob) {
      // 写回已开始就等待其提交，以免把已经保存的结果再生成一次。
      if (job.writing) return;
      if (job.status.state === 'queued') job.status = { id: job.status.id, state: 'failed', reason: 'cancelled' };
      job.controller?.abort();
    }
    function stop(reason: 'stopped' | 'consecutive_failures') {
      if (state !== 'running') return;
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
      selection.forEach(job => { job.status = { id: job.work.item.id, state: 'queued' }; });
      const iterator = selection.values();
      let failures = 0;
      async function consume() {
        for (const job of iterator) {
          if (job.status.state !== 'queued') continue;
          const id = job.work.item.id;
          const reason = await runGenerationItem(job, request.projectId, modelId, execute, writeback);
          job.status = reason ? { id, state: 'failed', reason } : { id, state: 'completed' };
          if (!reason) failures = 0;
          else if (reason !== 'cancelled' && ++failures >= 3) stop('consecutive_failures');
        }
      }
      const abort = () => stop('stopped');
      scope.signal.addEventListener('abort', abort, { once: true });
      completion = Promise.all(Array.from({ length: Math.min(selection.length, request.maxConcurrency) }, consume)).then(() => {
        scope.signal.removeEventListener('abort', abort);
        if (state === 'running') state = 'finished';
        busy = false;
      });
      return { status: 'started', batch };
    }
    const batch: GenerationBatch = {
      progress: () => ({ state, items: Array.from(jobs.values(), job => ({ ...job.status })) }),
      settled: () => completion,
      stop: () => stop('stopped'),
      cancelItem(id) { const job = jobs.get(id); if (job) cancel(job); },
      async retry(retryEvent, ids) {
        const scope = takeScope(retryEvent);
        if (!scope || scope.pluginId !== owner.pluginId || scope.signal.aborted) return { status: 'user_interface_required' };
        if (busy || !ids.length || ids.length !== new Set(ids).size) return { status: 'invalid_request' };
        const selection: GenerationJob[] = [];
        for (const id of ids) {
          const job = jobs.get(id);
          if (job?.status.state !== 'failed') return { status: 'invalid_request' };
          selection.push(job);
        }
        return start(scope, selection);
      },
    };
    return start(owner, [...jobs.values()]);
  };
}

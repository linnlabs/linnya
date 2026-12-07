import { IMAGE_GENERATION_TOOL_ERROR_CODES } from '@app/schemas';
import type { GenerationFailure, GenerationWriteback } from '../../pluginGeneration';
import type { GenerationExecution, GenerationJob } from '../definitions/generationWork.ts';

/** 写回与模型请求是两个提交点。只有写回失败时，下一轮才沿用已有产物。 */
export async function runGenerationItem(job: GenerationJob, projectId: string, modelId: string | null,
  execute: GenerationExecution, writeback: GenerationWriteback): Promise<GenerationFailure | undefined> {
  const id = job.work.item.id;
  const controller = new AbortController();
  job.controller = controller;
  job.status = { id, state: 'running' };
  try {
    if (!job.output) {
      if (!modelId) return job.work.kind === 'image'
        ? IMAGE_GENERATION_TOOL_ERROR_CODES.modelNotConfigured : 'text_generation.model_not_configured';
      const result = await execute(projectId, job.work, modelId, controller.signal);
      if (controller.signal.aborted) return 'cancelled';
      if ('failure' in result) return result.failure;
      job.output = result.output;
    }
    job.writing = true;
    await writeback(id, structuredClone(job.output));
    delete job.output;
  } catch {
    if (job.writing) return 'writeback_failed';
    return controller.signal.aborted ? 'cancelled' : 'invalid_response';
  } finally {
    delete job.controller;
    delete job.writing;
  }
}

import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { OneShotGenerationRequestSchema } from '@app/schemas';
import type { TextGenerationResult } from 'src/domains/model-inference';
import {
  classifyTextGenerationFailure,
  classifyTextGenerationReply,
  logTextGenerationFailure,
  settleTextGenerationAttempt,
  type TextGenerationAttemptFailure,
} from '../../../adapters/inference';
import type { OneShotDependencies, OneShotGenerationUseCase, OneShotProgress, OneShotTerminal } from '../definitions/oneShotGeneration';
import { failure, projectAttemptFailure } from '../functions/oneShotFailure';
import { prepareGeneration } from '../functions/prepareGeneration';
import { createVisibleAnswer } from '../functions/visibleAnswer';

const MAX_RETRIES = 2;

export function createOneShotGeneration({ text, getModelReasoning, record }: OneShotDependencies): OneShotGenerationUseCase {
  async function execute(
    input: unknown,
    signal?: AbortSignal,
    onProgress?: (event: OneShotProgress) => void,
  ): Promise<OneShotTerminal> {
    const startedAt = Date.now();
    const parsed = OneShotGenerationRequestSchema.safeParse(input);
    if (!parsed.success || !parsed.data.modelId.trim()) {
      const event = failure('invalid_request', 'invalid_request');
      logTextGenerationFailure({ startedAt }, event);
      return event;
    }
    const request = parsed.data;
    const { purpose, modelId } = request;
    if (!text) {
      const event = failure('model_unavailable', 'catalog_unavailable');
      logTextGenerationFailure({ startedAt, purpose, modelId }, event);
      return event;
    }
    try {
      const traceId = randomUUID();
      const { generation, processResponse } = prepareGeneration(request, getModelReasoning(modelId), signal);
      // 交付后调用方可能已经把正文写进文档。进程内只等待终态的调用没有分片接收者。
      let delivered = false;
      const deliver = (delta: string) => {
        if (!onProgress || !delta || signal?.aborted) return;
        delivered = true;
        onProgress({ type: 'delta', text: delta });
      };
      for (let retry = 0; ; retry++) {
        signal?.throwIfAborted();
        const attemptStartedAt = Date.now();
        const visible = createVisibleAnswer();
        let usage: TextGenerationResult['usage'];
        let event: OneShotTerminal;
        let failed: TextGenerationAttemptFailure | undefined;
        try {
          const reply = await text.stream(generation, {
            traceId,
            onUsage: value => { usage = value; },
            onAnswerDelta: chunk => deliver(visible.push(chunk)),
          });
          failed = classifyTextGenerationReply(reply, signal);
          if (failed) {
            event = projectAttemptFailure(failed);
          } else {
            const { text: answer, tail } = visible.finish();
            deliver(tail);
            event = { type: 'result', text: processResponse(answer), truncated: reply.finishReason === 'length' };
          }
        } catch (error) {
          failed = classifyTextGenerationFailure(error, signal);
          event = projectAttemptFailure(failed);
        }

        // 记账在重试判断之外，写账失败绝不能导致再次调用模型。
        settleTextGenerationAttempt(record,
          { purpose, modelId, startedAt: attemptStartedAt, usage, retries: retry }, failed);
        if (!failed?.retryable || delivered || retry >= MAX_RETRIES) return event;
        await delay(250 * 2 ** retry, undefined, { signal });
      }
    } catch (error) {
      const failed = classifyTextGenerationFailure(error, signal);
      if (!failed.cancelled) logTextGenerationFailure({ startedAt, purpose, modelId }, failed);
      return projectAttemptFailure(failed);
    }
  }

  return {
    runOneShot: execute,
    streamOneShot: (request, onProgress, signal) => execute(request, signal, onProgress),
  };
}

import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { OneShotGenerationRequestSchema, type OneShotGenerationRequest } from '@app/schemas';
import type { TextGenerationResult } from 'src/domains/model-inference';
import { getLogger } from 'src/shared/logger';
import type { OneShotDependencies, OneShotFailure, OneShotGenerationUseCase, OneShotProgress, OneShotTerminal } from '../definitions/oneShotGeneration';
import { classifyFailure, describeUnexpectedError, failure } from '../functions/oneShotFailure';
import { prepareGeneration } from '../functions/prepareGeneration';
import { createVisibleAnswer } from '../functions/visibleAnswer';

const logger = getLogger('OneShotGeneration');
const MAX_RETRIES = 2;

function report(event: OneShotFailure, startedAt: number, request?: OneShotGenerationRequest, error?: unknown) {
  const unexpected = error === undefined ? undefined : describeUnexpectedError(error);
  logger.warn('一次性生成失败', {
    purpose: request?.purpose, modelId: request?.modelId, kind: event.kind, code: event.code,
    durationMs: Date.now() - startedAt,
    ...(unexpected ? { unexpected } : {}),
  });
  return event;
}

export function createOneShotGeneration({ text, getModelReasoning, record }: OneShotDependencies): OneShotGenerationUseCase {
  async function streamOneShot(
    input: unknown,
    onProgress: (event: OneShotProgress) => void,
    signal?: AbortSignal,
  ): Promise<OneShotTerminal> {
    const start = Date.now();
    const parsed = OneShotGenerationRequestSchema.safeParse(input);
    if (!parsed.success || !parsed.data.modelId.trim()) {
      return report(failure('invalid_request', 'invalid_request'), start);
    }
    const request = parsed.data;
    const { purpose, modelId } = request;
    if (!text) return report(failure('model_unavailable', 'catalog_unavailable'), start, request);
    try {
      const traceId = randomUUID();
      const { generation, processResponse } = prepareGeneration(request, getModelReasoning(modelId), signal);
      for (let retry = 0; ; retry++) {
        signal?.throwIfAborted();
        const startedAt = Date.now();
        const visible = createVisibleAnswer();
        let emitted = false;
        let usage: TextGenerationResult['usage'];
        let event: OneShotTerminal;
        let retryable = false;
        let cancelled = false;
        let cause: unknown;
        try {
          const reply = await text.stream(generation, {
            traceId,
            onUsage: value => { usage = value; },
            onAnswerDelta: chunk => {
              const delta = visible.push(chunk);
              if (delta && !signal?.aborted) {
                onProgress({ type: 'delta', text: delta });
                emitted = true;
              }
            },
          });
          signal?.throwIfAborted();
          if (reply.finishReason === 'content_filter') {
            event = failure('content_filter', 'content_filter');
          } else {
            const { text: answer, tail } = visible.finish();
            if (tail) onProgress({ type: 'delta', text: tail });
            event = { type: 'result', text: processResponse(answer), truncated: reply.finishReason === 'length' };
          }
        } catch (error) {
          cause = error;
          ({ event, retryable, cancelled } = classifyFailure(error, signal));
        }

        // 模型准入拒绝尚未发出请求。记账在重试判断之外，写账失败绝不能导致再次调用模型。
        if (event.type === 'result' || event.kind !== 'model_unavailable') {
          record({ startedAt, purpose, modelId, usage,
            outcome: event.type === 'result' ? 'success' : cancelled ? 'cancelled' : 'failure' });
        }
        if (event.type === 'result' || cancelled) {
          // 用量表只按天累计，单次调用的耗时与用量靠这一行日志查。失败另由 report 记录。
          logger.info('一次性调用结束', {
            purpose, modelId, outcome: cancelled ? 'cancelled' : 'success',
            retries: retry, durationMs: Date.now() - startedAt,
            inputTokens: usage?.inputTokens, outputTokens: usage?.outputTokens,
          });
          return event;
        }
        report(event, startedAt, request, cause);
        if (!retryable || retry >= MAX_RETRIES) return event;
        if (emitted) onProgress({ type: 'reset' });
        await delay(250 * 2 ** retry, undefined, { signal });
      }
    } catch (error) {
      const { event, cancelled } = classifyFailure(error, signal);
      return cancelled ? event : report(event, start, request, error);
    }
  }

  return {
    streamOneShot,
    runOneShot: (request, signal) => streamOneShot(request, () => {}, signal),
  };
}

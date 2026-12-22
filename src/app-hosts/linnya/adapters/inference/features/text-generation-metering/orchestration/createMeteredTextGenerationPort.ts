import { randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import {
  TextGenerationFailure,
  validateTextGenerationRequest,
  type TextGenerationPort,
} from 'src/domains/model-inference';
import { createOneShotUsageRecorder, runMeteredModelCall } from '../../../../token-accounting';
import { createDefaultHostInferencePort } from '../../../orchestration/createDefaultHostInferencePort';
import { createTextGenerationPort } from '../../../orchestration/createTextGenerationPort';
import { classifyTextGenerationFailure, classifyTextGenerationReply } from '../functions/classifyTextGenerationAttempt';
import { logTextGenerationFailure, textGenerationSettlement } from './settleTextGenerationAttempt';

/**
 * 交给解析器和插件的文字端口。它们自带批次、超时与重试，这里不再重试，只为每次请求记用量和日志。
 */
export function createMeteredTextGenerationPort(db: Database.Database): TextGenerationPort {
  const text = createTextGenerationPort({ inferencePort: createDefaultHostInferencePort() });
  const record = createOneShotUsageRecorder(db);
  return {
    async generate(request) {
      const { purpose, modelId, signal } = request;
      signal?.throwIfAborted();
      const startedAt = Date.now();
      try {
        validateTextGenerationRequest(request);
      } catch (error) {
        logTextGenerationFailure({ startedAt }, classifyTextGenerationFailure(error, signal));
        throw error;
      }
      return runMeteredModelCall(textGenerationSettlement, record, {
        purpose, modelId,
        // 失败和取消之前也可能已经报告用量，因此从流式观察口取，不等返回值。
        request: onUsage => text.stream(request, { traceId: randomUUID(), onAnswerDelta: () => undefined, onUsage }),
        classifyError: error => ({ failure: classifyTextGenerationFailure(error, signal), error }),
        classifyReply: reply => classifyTextGenerationReply(reply, signal),
        reject: (code, message) => new TextGenerationFailure('protocol', code, false, message),
      });
    },
  };
}

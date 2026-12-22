import { randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import {
  TextGenerationFailure,
  type TextGenerationPort,
  type TextGenerationResult,
} from 'src/domains/model-inference';
import { createOneShotUsageRecorder } from '../../../../token-accounting';
import { createDefaultHostInferencePort } from '../../../orchestration/createDefaultHostInferencePort';
import { createTextGenerationPort } from '../../../orchestration/createTextGenerationPort';
import type { TextGenerationAttemptFailure } from '../definitions/textGenerationAttempt';
import { classifyTextGenerationFailure, classifyTextGenerationReply } from '../functions/classifyTextGenerationAttempt';
import { logTextGenerationFailure, settleTextGenerationAttempt } from './settleTextGenerationAttempt';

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
      let usage: TextGenerationResult['usage'];
      const settle = (failure?: TextGenerationAttemptFailure) => {
        const attempt = { purpose, modelId, startedAt, usage };
        try {
          settleTextGenerationAttempt(record, attempt, failure);
        } catch (error) {
          // 标成不可重试。调用方会按错误决定重试，写账失败不能换来再次请求模型。
          const failed = classifyTextGenerationFailure(error);
          logTextGenerationFailure(attempt, failed);
          throw new TextGenerationFailure('protocol', failed.code, false, '文字生成的用量没有写入');
        }
      };

      let reply: TextGenerationResult;
      try {
        // 失败和取消之前也可能已经报告用量，因此从流式观察口取，不等返回值。
        reply = await text.stream(request, {
          traceId: randomUUID(),
          onAnswerDelta: () => undefined,
          onUsage: value => { usage = value; },
        });
      } catch (error) {
        settle(classifyTextGenerationFailure(error, signal));
        throw error;
      }
      settle(classifyTextGenerationReply(reply, signal));
      return reply;
    },
  };
}

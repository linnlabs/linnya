import { getLogger } from 'src/shared/logger';
import type { OneShotAttempt } from '../../../../token-accounting';
import type { TextGenerationAttempt, TextGenerationAttemptFailure } from '../definitions/textGenerationAttempt';

const logger = getLogger('TextGeneration');

/** 输入未通过校验时没有可信的用途和模型，两个字段留空。 */
export function logTextGenerationFailure(
  { purpose, modelId, startedAt }: Partial<TextGenerationAttempt> & Pick<TextGenerationAttempt, 'startedAt'>,
  { kind, code, unexpected }: Pick<TextGenerationAttemptFailure, 'kind' | 'code' | 'unexpected'>,
): void {
  logger.warn('文字生成失败', {
    purpose, modelId, kind, code, durationMs: Date.now() - startedAt,
    ...(unexpected ? { unexpected } : {}),
  });
}

/** 一次性执行器与受管端口共用的结算：每次实际请求记一次用量并写一行日志。写账失败直接抛出，由调用方终止生成。 */
export function settleTextGenerationAttempt(
  record: (attempt: OneShotAttempt) => void,
  attempt: TextGenerationAttempt,
  failure?: TextGenerationAttemptFailure,
): void {
  const { purpose, modelId, startedAt, usage, retries } = attempt;
  const outcome = !failure ? 'success' : failure.cancelled ? 'cancelled' : 'failure';
  if (!failure || failure.requestSent) record({ startedAt, purpose, modelId, usage, outcome });
  if (failure && !failure.cancelled) {
    logTextGenerationFailure(attempt, failure);
    return;
  }
  // 用量表只按天累计，单次调用的耗时与用量靠这一行日志查。
  logger.info('文字生成结束', {
    purpose, modelId, outcome, durationMs: Date.now() - startedAt,
    inputTokens: usage?.inputTokens, outputTokens: usage?.outputTokens,
    ...(retries === undefined ? {} : { retries }),
  });
}

import { getLogger } from 'src/shared/logger';
import type { ModelCall, ModelCallFailure } from '../definitions/modelCall';
import type { OneShotUsageRecorder } from '../definitions/oneShotAttempt';

/** 各种模型调用共用的结算：每次实际请求记一次用量并写一行日志。label 是日志里的能力名称。 */
export function createModelCallSettlement(loggerName: string, label: string) {
  const logger = getLogger(loggerName);

  /** 输入未通过校验时没有可信的用途和模型，两个字段留空。 */
  function logFailure(
    { purpose, modelId, startedAt }: Partial<ModelCall> & Pick<ModelCall, 'startedAt'>,
    { kind, code, unexpected }: Pick<ModelCallFailure, 'kind' | 'code' | 'unexpected'>,
  ): void {
    logger.warn(`${label}失败`, {
      purpose, modelId, kind, code, durationMs: Date.now() - startedAt,
      ...(unexpected ? { unexpected } : {}),
    });
  }

  /** 写账失败直接抛出，由调用方终止，不能换来再次请求模型。 */
  function settle(record: OneShotUsageRecorder, call: ModelCall, failure?: ModelCallFailure): void {
    const { purpose, modelId, startedAt, usage, retries } = call;
    const outcome = !failure ? 'success' : failure.cancelled ? 'cancelled' : 'failure';
    if (!failure || failure.requestSent) record({ startedAt, purpose, modelId, usage, outcome });
    if (failure && !failure.cancelled) {
      logFailure(call, failure);
      return;
    }
    // 用量表只按天累计，单次调用的耗时与用量靠这一行日志查。
    logger.info(`${label}结束`, {
      purpose, modelId, outcome, durationMs: Date.now() - startedAt,
      inputTokens: usage?.inputTokens, outputTokens: usage?.outputTokens,
      ...(retries === undefined ? {} : { retries }),
    });
  }

  return { label, logFailure, settle };
}

export type ModelCallSettlement = ReturnType<typeof createModelCallSettlement>;

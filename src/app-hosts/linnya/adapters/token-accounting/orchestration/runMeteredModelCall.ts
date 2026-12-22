import type { CanonicalLlmUsage } from '@linnlabs/linnkit/contracts';
import type { ModelCallFailure } from '../definitions/modelCall';
import type { OneShotUsageRecorder } from '../definitions/oneShotAttempt';
import { describeUnexpectedError, UNCLASSIFIED_FAILURE_CODE } from '../functions/describeUnexpectedError';
import type { ModelCallSettlement } from './createModelCallSettlement';

export interface MeteredModelCall<T> {
  readonly purpose: string;
  readonly modelId: string;
  /** 失败和取消之前也可能已经报告用量，因此用量随到随报，不等返回值。 */
  readonly request: (reportUsage: (usage: CanonicalLlmUsage | undefined) => void) => Promise<T>;
  /** 归类失败，并给出交给调用方的错误。 */
  readonly classifyError: (error: unknown) => { readonly failure: ModelCallFailure; readonly error: unknown };
  /** 供应商正常返回但仍不算成功的情况，例如请求已被取消。 */
  readonly classifyReply?: (reply: T) => ModelCallFailure | undefined;
  /** 本能力自己的不可重试错误。 */
  readonly reject: (code: string, message: string) => Error;
}

/** 发出一次模型请求并结算。这里不重试，重试归调用方。 */
export async function runMeteredModelCall<T>(
  settlement: ModelCallSettlement,
  record: OneShotUsageRecorder,
  call: MeteredModelCall<T>,
): Promise<T> {
  const { purpose, modelId } = call;
  const startedAt = Date.now();
  let usage: CanonicalLlmUsage | undefined;
  const settle = (failure?: ModelCallFailure) => {
    const settled = { purpose, modelId, startedAt, usage };
    try {
      settlement.settle(record, settled, failure);
    } catch (error) {
      // 标成不可重试。调用方会按错误决定重试，写账失败不能换来再次请求模型。
      settlement.logFailure(settled, {
        kind: 'protocol', code: UNCLASSIFIED_FAILURE_CODE, unexpected: describeUnexpectedError(error),
      });
      throw call.reject(UNCLASSIFIED_FAILURE_CODE, `${settlement.label}的用量没有写入`);
    }
  };

  let reply: T;
  try {
    reply = await call.request(value => { usage = value; });
  } catch (cause) {
    const { failure, error } = call.classifyError(cause);
    settle(failure);
    throw error;
  }
  settle(call.classifyReply?.(reply));
  return reply;
}

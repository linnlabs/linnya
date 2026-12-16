import { OneShotGenerationError } from '../definitions/oneShotGeneration';
import type { ModelInferenceMessageKey } from '../definitions/modelInferenceMessageCatalog';
import { resolveCurrentModelInferenceMessage } from './resolveCurrentModelInferenceMessage';

const MESSAGE_KEY_BY_CODE: ReadonlyMap<string, ModelInferenceMessageKey> = new Map([
  ['provider_quota_exhausted', 'modelInference.oneShot.failure.quotaExhausted'],
  ['provider_http_402', 'modelInference.oneShot.failure.quotaExhausted'],
  // 供应商用同一个 429 表示额度用完和限流，状态码分不清，两种可能都要说明。
  ['provider_http_429', 'modelInference.oneShot.failure.providerLimit'],
  ['provider_stream_rate_limited', 'modelInference.oneShot.failure.rateLimited'],
  ['provider_http_401', 'modelInference.oneShot.failure.accessDenied'],
  ['provider_http_403', 'modelInference.oneShot.failure.accessDenied'],
]);

function failureMessageKey(error: OneShotGenerationError): ModelInferenceMessageKey {
  const byCode = MESSAGE_KEY_BY_CODE.get(error.code);
  if (byCode) return byCode;
  if (error.kind === 'model_unavailable') return 'modelInference.oneShot.failure.modelRejected';
  if (error.kind === 'content_filter') return 'modelInference.oneShot.failure.contentFiltered';
  // http_* 是本机服务的响应，不是网络中断，不能让用户去查网络。
  if (error.kind === 'transport' && !error.code.startsWith('http_')) {
    return 'modelInference.oneShot.failure.connectionLost';
  }
  return 'modelInference.oneShot.failure.generic';
}

/**
 * 一次性调用失败时给用户看的原因与下一步。
 * 只按稳定的分类和错误码判断：error.message 可能是网络层或供应商的技术文字，也不随界面语言变化。
 */
export function describeOneShotFailure(error: unknown): string {
  if (!(error instanceof OneShotGenerationError)) {
    return resolveCurrentModelInferenceMessage('modelInference.oneShot.failure.generic');
  }
  // 未配置模型由统一入口在发送前判定，message 已按用途和当前语言写好。
  if (error.code === 'one_shot.model_not_configured') return error.message;
  return resolveCurrentModelInferenceMessage(failureMessageKey(error));
}

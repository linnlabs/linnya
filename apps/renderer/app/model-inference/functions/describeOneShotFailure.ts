import { GenerationStreamError } from '../definitions/generationStream';
import { OneShotGenerationError } from '../definitions/oneShotGeneration';
import type { ModelInferenceMessageKey } from '../definitions/modelInferenceMessageCatalog';
import { resolveCurrentModelInferenceMessage } from './resolveCurrentModelInferenceMessage';

const MESSAGE_KEY_BY_CODE: ReadonlyMap<string, ModelInferenceMessageKey> = new Map([
  ['provider_quota_exhausted', 'modelInference.oneShot.failure.quotaExhausted'],
  ['provider_http_402', 'modelInference.oneShot.failure.quotaExhausted'],
  ['quota_exceeded', 'modelInference.oneShot.failure.quotaExhausted'],
  ['insufficient_quota', 'modelInference.oneShot.failure.quotaExhausted'],
  // 供应商用同一个 429 表示额度用完和限流，状态码分不清，两种可能都要说明。
  ['provider_http_429', 'modelInference.oneShot.failure.providerLimit'],
  ['provider_stream_rate_limited', 'modelInference.oneShot.failure.rateLimited'],
  ['rate_limit', 'modelInference.oneShot.failure.rateLimited'],
  ['too_many_requests', 'modelInference.oneShot.failure.rateLimited'],
  ['provider_http_401', 'modelInference.oneShot.failure.accessDenied'],
  ['provider_http_403', 'modelInference.oneShot.failure.accessDenied'],
  ['auth_failed', 'modelInference.oneShot.failure.accessDenied'],
  ['authentication_failed', 'modelInference.oneShot.failure.accessDenied'],
  ['invalid_api_key', 'modelInference.oneShot.failure.accessDenied'],
  ['auth', 'modelInference.oneShot.failure.accessDenied'],
  ['inference.credential_invalid', 'modelInference.oneShot.failure.accessDenied'],
  ['content_filter', 'modelInference.oneShot.failure.contentFiltered'],
  ['content_filtered', 'modelInference.oneShot.failure.contentFiltered'],
  ['model_not_found', 'modelInference.oneShot.failure.modelRejected'],
  ['inference.model_not_found', 'modelInference.oneShot.failure.modelRejected'],
  ['inference_model_not_found', 'modelInference.oneShot.failure.modelRejected'],
  ['inference.model_not_chat', 'modelInference.oneShot.failure.modelRejected'],
  ['inference.route_missing', 'modelInference.oneShot.failure.modelRejected'],
  ['network_error', 'modelInference.oneShot.failure.connectionLost'],
  ['provider_stream_error', 'modelInference.oneShot.failure.connectionLost'],
  ['provider_network_error', 'modelInference.oneShot.failure.connectionLost'],
  ['provider_timeout', 'modelInference.oneShot.failure.connectionLost'],
  ['provider_stream_timeout', 'modelInference.oneShot.failure.connectionLost'],
  ['transport_error', 'modelInference.oneShot.failure.connectionLost'],
]);

function normalizeFailureCode(code: string | undefined): string {
  if (!code) return '';
  return code.trim().toLowerCase().replace(/^llm\./, '');
}

function failureMessageKey(error: OneShotGenerationError): ModelInferenceMessageKey {
  const byCode = MESSAGE_KEY_BY_CODE.get(normalizeFailureCode(error.code));
  if (byCode) return byCode;
  if (error.kind === 'model_unavailable') return 'modelInference.oneShot.failure.modelRejected';
  if (error.kind === 'content_filter') return 'modelInference.oneShot.failure.contentFiltered';
  // http_* 是本机服务的响应，不是网络中断，不能让用户去查网络。
  if (error.kind === 'transport' && !error.code.startsWith('http_')) {
    return 'modelInference.oneShot.failure.connectionLost';
  }
  return 'modelInference.oneShot.failure.generic';
}

function generationStreamFailureMessageKey(error: GenerationStreamError): ModelInferenceMessageKey {
  const byCode = MESSAGE_KEY_BY_CODE.get(normalizeFailureCode(error.errorCode));
  if (byCode) return byCode;
  if (error.code === 'transport_error') {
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

/**
 * 独立 Agent 流（streamAgentRun）失败时给用户看的原因与下一步。
 * 与一次性调用共用同一套错误码映射与本地化文案，不把原始技术错误文字直接展示给用户。
 */
export function describeGenerationStreamFailure(error: unknown): string {
  if (!(error instanceof GenerationStreamError)) {
    return resolveCurrentModelInferenceMessage('modelInference.oneShot.failure.generic');
  }
  return resolveCurrentModelInferenceMessage(generationStreamFailureMessageKey(error));
}

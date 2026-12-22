import {
  INVALID_TEXT_GENERATION_REQUEST_CODE,
  TextGenerationFailure,
  type TextGenerationResult,
} from 'src/domains/model-inference';
import { INFERENCE_ADMISSION_ERROR_CODES as admission } from '../../../definitions/inferenceAdmissionError';
import { describeUnexpectedError } from 'src/shared/logging';
import { UNCLASSIFIED_FAILURE_CODE } from '../../../../token-accounting';
import type { TextGenerationAttemptFailure } from '../definitions/textGenerationAttempt';

/** 用户改模型设置就能解决的准入拒绝。 */
const unavailable = new Set<string>([
  admission.MODEL_NOT_FOUND, admission.MODEL_NOT_CHAT, admission.ROUTE_MISSING,
  admission.CAPABILITY_MISSING, admission.CAPABILITY_ROUTE_MISMATCH, admission.CREDENTIAL_INVALID,
]);
/** 事件路由不符和用量缺失要等供应商响应后才能发现，因此不在这里。 */
const rejectedBeforeRequest = new Set<string>([
  ...unavailable, INVALID_TEXT_GENERATION_REQUEST_CODE,
  admission.OUTPUT_LIMIT_EXCEEDED, admission.IMAGE_PLACEMENT_UNSUPPORTED,
  admission.TOOL_CHOICE_UNKNOWN, admission.DUPLICATE_TOOL_NAME,
]);

const cancelled: TextGenerationAttemptFailure = {
  kind: 'transport', code: 'request_aborted', retryable: false, cancelled: true, requestSent: true,
};

/** 不把异常消息、原始请求或供应商响应投影到日志与传输层。 */
export function classifyTextGenerationFailure(
  error: unknown,
  signal?: AbortSignal,
): TextGenerationAttemptFailure {
  const known = error instanceof TextGenerationFailure ? error : undefined;
  if (signal?.aborted || known?.kind === 'aborted') return cancelled;
  if (!known) {
    return {
      kind: 'protocol', code: UNCLASSIFIED_FAILURE_CODE, retryable: false, cancelled: false, requestSent: true,
      unexpected: describeUnexpectedError(error),
    };
  }
  return {
    kind: unavailable.has(known.code) ? 'model_unavailable' : known.kind,
    code: known.code, retryable: known.retryable, cancelled: false,
    requestSent: !rejectedBeforeRequest.has(known.code),
  };
}

/** 供应商正常收尾时，已取消和内容拦截仍不是一次成功。 */
export function classifyTextGenerationReply(
  reply: TextGenerationResult,
  signal?: AbortSignal,
): TextGenerationAttemptFailure | undefined {
  if (signal?.aborted) return cancelled;
  if (reply.finishReason !== 'content_filter') return undefined;
  return {
    kind: 'content_filter', code: 'content_filter', retryable: false, cancelled: false, requestSent: true,
  };
}

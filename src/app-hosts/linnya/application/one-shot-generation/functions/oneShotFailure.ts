import type { OneShotFailureKind } from '@app/schemas';
import { TextGenerationFailure } from 'src/domains/model-inference';
import { INFERENCE_ADMISSION_ERROR_CODES as admission } from '../../../adapters/inference';
import type { OneShotFailure } from '../definitions/oneShotGeneration';

const unavailable = new Set<string>([
  admission.MODEL_NOT_FOUND, admission.MODEL_NOT_CHAT, admission.ROUTE_MISSING,
  admission.CAPABILITY_MISSING, admission.CAPABILITY_ROUTE_MISMATCH, admission.CREDENTIAL_INVALID,
]);
const messages: Record<OneShotFailureKind, string> = {
  invalid_request: '生成请求无效。',
  model_unavailable: '所选模型不可用。请检查模型设置。',
  transport: '模型连接中断。',
  provider: '模型服务无法完成请求。',
  protocol: '无法处理生成结果。',
  content_filter: '模型服务已过滤生成内容。',
};

export function failure(kind: OneShotFailureKind, code: string): OneShotFailure {
  return { type: 'failure', kind, code, message: messages[kind] };
}

/** 不把异常消息、原始请求或供应商响应投影到日志与传输层。 */
export function classifyFailure(error: unknown, signal?: AbortSignal) {
  const known = error instanceof TextGenerationFailure ? error : undefined;
  if (signal?.aborted || known?.kind === 'aborted') {
    return {
      event: { ...failure('transport', 'request_aborted'), message: '已取消生成。' },
      cancelled: true, retryable: false,
    };
  }
  if (!known) {
    return { event: failure('protocol', 'generation_failed'), cancelled: false, retryable: false };
  }
  const kind = unavailable.has(known.code) ? 'model_unavailable' : known.kind;
  return { event: failure(kind, known.code), cancelled: false, retryable: known.retryable };
}

import type { OneShotFailureKind } from '@app/schemas';
import type { TextGenerationResult } from 'src/domains/model-inference';

/** 一次文字请求的结算事实。不含提示词、回复或原始异常，可以直接写日志。 */
export interface TextGenerationAttempt {
  readonly purpose: string;
  readonly modelId: string;
  readonly startedAt: number;
  readonly usage?: TextGenerationResult['usage'];
  /** 只有自己负责重试的执行器知道第几次。受管端口的重试归调用方，这里留空。 */
  readonly retries?: number;
}

export interface TextGenerationAttemptFailure {
  readonly kind: OneShotFailureKind;
  readonly code: string;
  readonly retryable: boolean;
  readonly cancelled: boolean;
  /** 请求不合格或模型准入拒绝时还没有联系供应商，不能算作一次调用。 */
  readonly requestSent: boolean;
  /** 未归类异常的类型名与稳定错误码。 */
  readonly unexpected?: string;
}

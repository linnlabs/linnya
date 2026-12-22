import type { CanonicalLlmUsage } from '@linnlabs/linnkit/contracts';

/** 未归类异常统一用这个错误码，写账失败也在其中。 */
export const UNCLASSIFIED_FAILURE_CODE = 'generation_failed';

/** 一次模型请求的结算事实。不含输入、输出或原始异常，可以直接写日志。 */
export interface ModelCall {
  readonly purpose: string;
  readonly modelId: string;
  readonly startedAt: number;
  readonly usage?: CanonicalLlmUsage;
  /** 只有自己负责重试的执行器知道第几次。受管端口的重试归调用方，这里留空。 */
  readonly retries?: number;
}

export interface ModelCallFailure {
  readonly kind: string;
  readonly code: string;
  readonly cancelled: boolean;
  /** 请求不合格或模型准入拒绝时还没有联系供应商，不能算作一次调用。 */
  readonly requestSent: boolean;
  /** 未归类异常的类型名与稳定错误码。 */
  readonly unexpected?: string;
}

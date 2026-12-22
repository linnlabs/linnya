import type { CanonicalLlmUsage } from '@linnlabs/linnkit/contracts';

export interface OneShotAttempt {
  readonly startedAt: number;
  /** 一次性用途或受管端口的调用方用途。各自的取值由请求类型约束，记账只当分组键。 */
  readonly purpose: string;
  readonly modelId: string;
  readonly outcome: 'success' | 'failure' | 'cancelled';
  readonly usage?: CanonicalLlmUsage;
}

export type OneShotUsageRecorder = (attempt: OneShotAttempt) => void;

import type { OneShotPurpose } from '@app/schemas';
import type { CanonicalLlmUsage } from '@linnlabs/linnkit/contracts';

export interface OneShotAttempt {
  readonly startedAt: number;
  readonly purpose: OneShotPurpose;
  readonly modelId: string;
  readonly outcome: 'success' | 'failure' | 'cancelled';
  readonly usage?: CanonicalLlmUsage;
}

import type { OneShotFailureKind } from '@app/schemas';
import type { ModelCallFailure } from '../../../../token-accounting';

export interface TextGenerationAttemptFailure extends ModelCallFailure {
  readonly kind: OneShotFailureKind;
  readonly retryable: boolean;
}

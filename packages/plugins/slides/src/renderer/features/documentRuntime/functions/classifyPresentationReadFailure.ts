import { readFailureDetail } from '../../../shared/failureDetail';
import type { DocumentRuntimeMessageKey } from '../definitions/documentRuntimeMessages';
import type { PresentationReadFailure } from '../definitions/presentationReadFailure';
import { ViewVersionMismatchError } from '../definitions/viewVersionMismatchError';

export function classifyPresentationReadFailure(error: unknown): PresentationReadFailure {
  return {
    reason: error instanceof ViewVersionMismatchError ? 'view_version_mismatch' : 'unexpected',
    detail: readFailureDetail(error),
  };
}

export function presentationReadFailureMessageKey(failure: PresentationReadFailure): DocumentRuntimeMessageKey {
  return failure.reason === 'view_version_mismatch'
    ? 'slides.documentRuntime.error.viewVersionMismatch'
    : 'slides.documentRuntime.error.readFailed';
}

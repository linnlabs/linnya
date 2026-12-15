import {
  readSlidesBackendFailureMessageRef,
  resolveSlidesBackendFailureMessageByKey,
  type SlidesLocalizationTranslate,
} from '../../../shared/backendFailureMessages';
import { readFailureDetail } from '../../../shared/failureDetail';
import { DOCUMENT_RUNTIME_FALLBACKS } from '../definitions/documentRuntimeMessages';
import type { PresentationReadFailure } from '../definitions/presentationReadFailure';
import { ViewVersionMismatchError } from '../definitions/viewVersionMismatchError';

export function classifyPresentationReadFailure(error: unknown): PresentationReadFailure {
  const detail = readFailureDetail(error);
  if (error instanceof ViewVersionMismatchError) {
    return { reason: 'view_version_mismatch', detail };
  }
  const backendMessage = readSlidesBackendFailureMessageRef(error);
  if (backendMessage) {
    return {
      reason: 'backend_message',
      messageKey: backendMessage.key,
      ...(backendMessage.params ? { messageParams: backendMessage.params } : {}),
      detail,
    };
  }
  return { reason: 'unexpected', detail };
}

export function resolvePresentationReadFailureMessage(
  failure: PresentationReadFailure,
  translate: SlidesLocalizationTranslate,
): string {
  if (failure.reason === 'view_version_mismatch') {
    const key = 'slides.documentRuntime.error.viewVersionMismatch';
    return translate(key, DOCUMENT_RUNTIME_FALLBACKS[key]);
  }
  if (failure.reason === 'backend_message') {
    return resolveSlidesBackendFailureMessageByKey(
      failure.messageKey,
      translate,
      failure.messageParams,
    );
  }
  const key = 'slides.documentRuntime.error.readFailed';
  return translate(key, DOCUMENT_RUNTIME_FALLBACKS[key]);
}

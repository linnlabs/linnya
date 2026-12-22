import type { CanonicalInferenceEvent } from '@linnlabs/linnkit/ports';
import {
  projectAiSdkFailureObservation,
  type AiSdkFailurePhase,
  type AiSdkProviderFailureClassifier,
} from '../features/failure-projection';
import type {
  AiSdkLanguageDiagnosticSink,
  AiSdkLanguageStreamPartType,
} from '../definitions/aiSdkLanguageDiagnostic';

export function failureEvent(
  error: unknown,
  signal: AbortSignal | undefined,
  phase: AiSdkFailurePhase,
  providerClassifier: AiSdkProviderFailureClassifier | undefined,
  diagnosticSink: AiSdkLanguageDiagnosticSink | undefined,
  diagnosticContext: {
    readonly attempt_id: string;
    readonly request_fingerprint: string;
  },
  streamPartType?: AiSdkLanguageStreamPartType,
): CanonicalInferenceEvent {
  const observation = projectAiSdkFailureObservation(error, signal, phase, providerClassifier);
  if (observation.failure.kind !== 'aborted') {
    diagnosticSink?.publish({
      type: 'failure_projected',
      ...diagnosticContext,
      phase: observation.diagnostic.phase,
      error_shape: observation.diagnostic.error_shape,
      ...(observation.diagnostic.invariant_code === undefined
        ? {}
        : { invariant_code: observation.diagnostic.invariant_code }),
      ...(streamPartType === undefined ? {} : { stream_part_type: streamPartType }),
      ...(observation.diagnostic.sdk_error_details === undefined
        ? {}
        : { sdk_error_details: observation.diagnostic.sdk_error_details }),
      ...(observation.diagnostic.provider_error_excerpt === undefined
        ? {}
        : { provider_error_excerpt: observation.diagnostic.provider_error_excerpt }),
      ...(observation.diagnostic.provider_signal === undefined
        ? {}
        : { provider_signal: observation.diagnostic.provider_signal }),
      failure_kind: observation.failure.kind,
      failure_code: observation.failure.code,
      retryable: observation.failure.retryable,
    });
  }
  return { type: 'failure', ...observation.failure };
}

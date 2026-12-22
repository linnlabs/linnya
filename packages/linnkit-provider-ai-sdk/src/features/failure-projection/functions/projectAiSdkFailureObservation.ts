import {
  AISDKError,
  APICallError,
  EmptyResponseBodyError,
  InvalidResponseDataError,
  JSONParseError,
  TypeValidationError,
  UnsupportedFunctionalityError,
} from '@ai-sdk/provider';
import { AiSdkErrorMarker } from './aiSdkErrorMarker';

import type {
  AiSdkFailureErrorShape,
  AiSdkFailureObservation,
  AiSdkFailureSdkDetails,
} from '../definitions/aiSdkFailureObservation';
import type {
  AiSdkFailurePhase,
  AiSdkProviderFailureClassifier,
} from '../definitions/aiSdkFailureProjection';
import { AiSdkHostStreamInvariantError } from '../definitions/aiSdkHostStreamInvariantError';
import { AiSdkToolCallError } from '../definitions/aiSdkToolCallError';
import {
  classifyAiSdkFailure,
  projectAiSdkProviderSignal,
} from './classifyAiSdkFailure';
import { projectProviderErrorExcerpt } from './projectProviderErrorExcerpt';

function readSafeErrorShape(error: unknown): AiSdkFailureErrorShape {
  if (error instanceof AiSdkHostStreamInvariantError) return 'host_stream_invariant';
  if (error instanceof AiSdkToolCallError) return 'tool_call_error';
  if (APICallError.isInstance(error)) return 'api_call_error';
  if (TypeValidationError.isInstance(error)) return 'response_schema_error';
  if (InvalidResponseDataError.isInstance(error)) return 'invalid_response_data_error';
  if (JSONParseError.isInstance(error)) return 'response_json_error';
  if (EmptyResponseBodyError.isInstance(error)) return 'empty_response_error';
  if (UnsupportedFunctionalityError.isInstance(error)) {
    return 'unsupported_functionality_error';
  }
  if (error instanceof TypeError) return 'transport_type_error';
  if (AiSdkErrorMarker.isStreamProviderError(error)) return 'stream_provider_error';
  if (AISDKError.isInstance(error)) return 'ai_sdk_error';
  if (typeof error === 'object' && error !== null && !(error instanceof Error)) {
    return 'decoded_provider_error';
  }
  if (error instanceof Error) return 'plain_error';
  return 'unknown_thrown_value';
}

function readSdkDetails(error: unknown): AiSdkFailureSdkDetails | undefined {
  if (AiSdkErrorMarker.isStreamProviderError(error)) {
    return { sdk_retryable: error.isRetryable };
  }
  if (APICallError.isInstance(error)) {
    return {
      sdk_retryable: error.isRetryable,
      ...(error.statusCode === undefined ? {} : { http_status: error.statusCode }),
      ...(error.cause === undefined ? {} : { cause_shape: readSafeErrorShape(error.cause) }),
    };
  }
  if (InvalidResponseDataError.isInstance(error)) {
    return { response_data_state: error.data === undefined ? 'absent' : 'present' };
  }
  if (TypeValidationError.isInstance(error)) {
    return {
      response_data_state: error.value === undefined ? 'absent' : 'present',
      cause_shape: readSafeErrorShape(error.cause),
    };
  }
  return undefined;
}

export function projectAiSdkFailureObservation(
  error: unknown,
  signal: AbortSignal | undefined,
  phase: AiSdkFailurePhase,
  providerClassifier?: AiSdkProviderFailureClassifier
): AiSdkFailureObservation {
  const providerSignal = projectAiSdkProviderSignal(error);
  const sdkDetails = readSdkDetails(error);
  const providerErrorExcerpt = projectProviderErrorExcerpt(error);
  return {
    failure: classifyAiSdkFailure(error, signal, phase, providerClassifier),
    diagnostic: {
      phase,
      error_shape: readSafeErrorShape(error),
      ...(error instanceof AiSdkHostStreamInvariantError
        ? { invariant_code: error.invariant_code }
        : {}),
      ...(providerSignal === undefined ? {} : { provider_signal: providerSignal }),
      ...(sdkDetails === undefined ? {} : { sdk_error_details: sdkDetails }),
      ...(providerErrorExcerpt === undefined ? {} : { provider_error_excerpt: providerErrorExcerpt }),
    },
  };
}
